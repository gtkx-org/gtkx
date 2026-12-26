import type * as Native from "../main.js";
import type {
    ArrayKind,
    CompiledDescriptor,
    Descriptor,
    ExternalObject,
    FunctionOptions,
    FunctionSignature,
    RegisterClassVfunc,
} from "../main.js";

type Binding = typeof Native;
type Family = "call" | "callback" | "vfunc" | "signal";
type Callable = (...args: never[]) => unknown;
type Value = { kind: string; transfer: string; mode: string; signature?: Signature };
type Signature = {
    label: string;
    args: Value[];
    returns: Value;
    hasCallbacks: boolean;
    cells: Map<Family, { entry: string[]; exit: string[] }>;
};
type Marshalled =
    | ExternalObject<CompiledDescriptor>
    | ExternalObject<CompiledDescriptor>[]
    | ExternalObject<FunctionSignature>;
type TakesMarshalled<Args extends unknown[]> = {
    [Index in keyof Args]: [Extract<Args[Index], Marshalled>] extends [never] ? never : true;
}[number];
/** The native functions that take a compiled descriptor or signature, each of which the recorder must wrap. */
type Marshalling = {
    [Name in keyof Binding]: Binding[Name] extends (...args: infer Args) => unknown
        ? true extends TakesMarshalled<Args>
            ? Name
            : never
        : never;
}[keyof Binding];

/**
 * The cells a process marshalled, those marshalled since its running test started, and those marshalled by a test before
 * a release check passed.
 */
type RecordedShapes = { exercised: Set<string>; pending: Set<string>; released: Set<string> };

declare global {
    var gtkxNativeShapes: RecordedShapes | undefined;
}

const containers: Record<ArrayKind, string> = {
    array: "carray-zt",
    sized: "carray-sized",
    fixed: "carray-fixed",
    cursor: "carray-cursor",
    input: "carray-input",
    glist: "glist",
    gslist: "gslist",
    gptrarray: "gptrarray",
    garray: "garray",
    gbytearray: "gbytearray",
};
/** The kinds of the records the native layer marshals with a codec of their own. */
const boxedKinds: Partial<Record<string, string>> = { GValue: "gvalue", GError: "gerror", GClosure: "closure" };
/** The kinds of the fundamentals the native layer marshals with a codec of their own, by their unref function. */
const fundamentalKinds: Partial<Record<string, string>> = {
    g_variant_unref: "variant",
    g_param_spec_unref: "paramspec",
};
const SIGNAL_HANDLER = "The handler for signal ";

/** The kind of a descriptor, with the kinds of its elements, such as `glist<object>`. */
const kindFor = (descriptor: Descriptor): string => {
    switch (descriptor.kind) {
        case "int8":
        case "uint8":
        case "int16":
        case "uint16":
        case "int32":
        case "uint32":
        case "bigint64":
        case "biguint64":
        case "float32":
        case "float64":
            return "scalar";
        case "bytes":
            return "string";
        case "buffer":
            return "pointer";
        case "matchInfo":
            return "matchinfo";
        case "boxed":
            return boxedKinds[descriptor.typeName] ?? (descriptor.isRefCounted === true ? "boxed-refcounted" : "boxed");
        case "fundamental":
            return fundamentalKinds[descriptor.unrefLabel] ?? "fundamental";
        case "array":
            return `${containers[descriptor.arrayKind]}<${kindFor(descriptor.itemDescriptor)}>`;
        case "hashtable":
            return `ghashtable<${kindFor(descriptor.keyDescriptor)},${kindFor(descriptor.valueDescriptor)}>`;
        case "ref":
            return kindFor(descriptor.innerDescriptor);
        case "object":
        case "struct":
        case "callback":
        case "void":
            return descriptor.kind;
    }
};

const getOwnership = (descriptor: Descriptor): string | undefined => {
    if (descriptor.kind === "ref") return getOwnership(descriptor.innerDescriptor);
    return "ownership" in descriptor ? descriptor.ownership : undefined;
};

/** The GIR transfer of a descriptor: `none`, `container` or `full`, or `-` for a value without an owner. */
const transferFor = (descriptor: Descriptor): string => {
    const value = descriptor.kind === "ref" ? descriptor.innerDescriptor : descriptor;
    const ownership = getOwnership(value);
    if (ownership === undefined) return "-";
    if (ownership === "borrowed") return "none";
    if (value.kind === "array" && value.elementOwnership === "container") return "container";
    const element =
        value.kind === "array"
            ? getOwnership(value.itemDescriptor)
            : value.kind === "hashtable"
              ? (getOwnership(value.valueDescriptor) ?? getOwnership(value.keyDescriptor))
              : undefined;
    return element === "borrowed" ? "container" : ownership;
};

const modeFor = (descriptor: Descriptor): string => {
    if (descriptor.kind === "ref") return descriptor.inout ? "inout" : "out";
    return "isCallerAllocated" in descriptor && descriptor.isCallerAllocated ? "out-caller-allocated" : "in";
};

const cellsFor = (signature: Signature, family: Family): { entry: string[]; exit: string[] } => {
    const cached = signature.cells.get(family);
    if (cached !== undefined) return cached;
    const cell = (position: string, value: Value) => `${family}.${position} ${value.kind} ${value.transfer}`;
    const args = signature.args.filter((value) => value.kind !== "void");
    const inbound = family === "call" ? [] : args.filter((value) => value.mode === "in");
    const cells = {
        entry: inbound.map((value) => cell(family === "signal" ? "arg" : "in", value)),
        exit: [
            ...args.filter((value) => !inbound.includes(value)).map((value) => cell(value.mode, value)),
            ...(signature.returns.kind === "void" ? [] : [cell("return", signature.returns)]),
        ],
    };
    signature.cells.set(family, cells);
    return cells;
};

const isCallable = (value: unknown): value is Callable => typeof value === "function";

/** Whether a loaded module is GTKX's native binding. */
const isBinding = (value: unknown): value is Binding =>
    typeof value === "object" && value !== null && "compileDescriptor" in value;

/** The shape cells the ASan loader's recorder has seen this process marshal, and those a release check covered. */
const getRecordedShapes = (): RecordedShapes => {
    const shapes = globalThis.gtkxNativeShapes;
    if (shapes === undefined) throw new Error("The native suite records shapes only through the ASan loader");
    return shapes;
};

/** Credits the cells marshalled since the running test started to the release check that just passed. */
const creditReleaseCheck = (): void => {
    const { pending, released } = getRecordedShapes();
    for (const cell of pending) released.add(cell);
};

/**
 * Wraps the native binding so that every value it marshals records its shape cell, `<position> <kind> <transfer>`,
 * such as `call.return glist<object> container`. A value C passes to a JavaScript callback, vfunc or signal handler
 * counts when C invokes it. The recorder finds descriptors and signatures through weak maps and keeps only their
 * shapes, so it holds no reference to a descriptor, a signature or a wrapper.
 */
const recordShapes = (binding: Binding): Binding => {
    const native = { ...binding };
    const shapes: RecordedShapes = { exercised: new Set(), pending: new Set(), released: new Set() };
    const values = new WeakMap<ExternalObject<CompiledDescriptor>, Value>();
    const signatures = new WeakMap<ExternalObject<FunctionSignature>, Signature>();
    globalThis.gtkxNativeShapes = shapes;

    const record = (cells: string[]): void => {
        for (const cell of cells) {
            shapes.exercised.add(cell);
            shapes.pending.add(cell);
        }
    };
    const valueFor = (descriptor: ExternalObject<CompiledDescriptor>): Value => {
        const value = values.get(descriptor);
        if (value === undefined) throw new Error("The shape recorder did not see this descriptor compiled");
        return value;
    };
    const signatureFor = (signature: ExternalObject<FunctionSignature>): Signature => {
        const recorded = signatures.get(signature);
        if (recorded === undefined) throw new Error("The shape recorder did not see this signature bound");
        return recorded;
    };
    const invoked = (signature: Signature, family: Family, fn: Callable): Callable => {
        const { entry, exit } = cellsFor(signature, family);
        return function (this: unknown, ...args: never[]): unknown {
            record(entry);
            const result: unknown = Reflect.apply(fn, this, args);
            record(exit);
            return result;
        };
    };
    const callbackInput = (signature: Signature, index: number, input: unknown): unknown => {
        const callback = signature.args[index]?.signature;
        return callback !== undefined && isCallable(input) ? invoked(callback, "callback", input) : input;
    };
    const vfuncs = (list: RegisterClassVfunc[]): RegisterClassVfunc[] =>
        list.map((vfunc) => ({ ...vfunc, fn: invoked(signatureFor(vfunc.signature), "vfunc", vfunc.fn) }));
    const familyFor = (signature: Signature, options: FunctionOptions): Family | undefined => {
        if (options.kind === "pointer") return "callback";
        if (!options.genericMarshal) return undefined;
        return signature.label.startsWith(SIGNAL_HANDLER) ? "signal" : "callback";
    };
    const marshalled = <T>(position: string, descriptor: ExternalObject<CompiledDescriptor>, result: T): T => {
        const value = valueFor(descriptor);
        record([`${position} ${value.kind} ${value.transfer}`]);
        return result;
    };
    const wrappers: Pick<Binding, Marshalling | "compileDescriptor" | "registerClass"> = {
        compileDescriptor: (descriptor) => {
            const compiled = native.compileDescriptor(descriptor);
            values.set(compiled, {
                kind: kindFor(descriptor),
                transfer: transferFor(descriptor),
                mode: modeFor(descriptor),
                ...(descriptor.kind === "callback" ? { signature: signatureFor(descriptor.signature) } : {}),
            });
            return compiled;
        },
        bindFunction: (args, returns, label, layout, callback) => {
            const signature = native.bindFunction(args, returns, label, layout, callback);
            const recorded = args.map(valueFor);
            signatures.set(signature, {
                label,
                args: recorded,
                returns: valueFor(returns),
                hasCallbacks: recorded.some((value) => value.signature !== undefined),
                cells: new Map(),
            });
            return signature;
        },
        bindCall: (signature, target) => {
            const recorded = signatureFor(signature);
            const bound = native.bindCall(signature, target);
            return (options, collect, ...inputs) => {
                const produce = options?.produce;
                const result = !recorded.hasCallbacks
                    ? bound(options, collect, ...inputs)
                    : produce === undefined
                      ? bound(options, collect, ...inputs.map((input, index) => callbackInput(recorded, index, input)))
                      : bound(
                            { ...options, produce: (index) => callbackInput(recorded, index, produce(index)) },
                            collect,
                        );
                record(cellsFor(recorded, "call").exit);
                return result;
            };
        },
        createFunction: (signature, callback, options) => {
            const recorded = signatureFor(signature);
            const family = familyFor(recorded, options);
            return native.createFunction(
                signature,
                family !== undefined && isCallable(callback) ? invoked(recorded, family, callback) : callback,
                options,
            );
        },
        registerClass: (name, parentType, options) =>
            native.registerClass(name, parentType, {
                ...options,
                vfuncs: vfuncs(options.vfuncs),
                interfaces: options.interfaces.map((entry) => ({ ...entry, vfuncs: vfuncs(entry.vfuncs) })),
            }),
        readField: (descriptor, handle, offset) =>
            marshalled("field.read", descriptor, native.readField(descriptor, handle, offset)),
        readValueField: (descriptor, handle, offset) =>
            marshalled("field.read", descriptor, native.readValueField(descriptor, handle, offset)),
        writeField: (descriptor, handle, offset, input) =>
            marshalled("field.write", descriptor, native.writeField(descriptor, handle, offset, input)),
        writeValueField: (descriptor, handle, offset, input) =>
            marshalled("field.write", descriptor, native.writeValueField(descriptor, handle, offset, input)),
        setValuePointer: (value, descriptor, input, isCallScoped) =>
            marshalled("gvalue.set", descriptor, native.setValuePointer(value, descriptor, input, isCallScoped)),
    };

    return { ...native, ...wrappers };
};

export {
    boxedKinds,
    creditReleaseCheck,
    fundamentalKinds,
    getRecordedShapes,
    isBinding,
    kindFor,
    recordShapes,
    transferFor,
};
