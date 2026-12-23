import {
    addWrapperHandler,
    alloc,
    emitSignal as gSignalEmitv,
    type ExternalObject,
    type Handle,
    readCountedArray,
} from "./native.js";
import { type AnyClass, toCamelIdentifier, upperFirst } from "@gtkx/utils";
import type { Descriptor } from "./descriptor-types.js";
import { type Arg, argumentRejection, isCallerAllocatedArg, isInoutArg, isMissingArg, isOutputArg } from "./arg.js";
import { bind } from "./bind.js";
import type { ArgumentRejection } from "./call.js";
import { wrapCallback } from "./callback.js";
import { newCCallbackClosure, newSignalClosure } from "./closure.js";
import {
    biguint64T,
    booleanT,
    bufferT,
    boxedT,
    type CallbackDescriptor,
    gtypeT,
    objectT,
    refT,
    sizedArrayT,
    stringT,
    uint32T,
    voidT,
} from "./descriptors.js";
import { readPointerField } from "./field.js";
import { LIB } from "./library.js";
import { coerceGType, getClassType, getHandle, getInstanceType } from "./registry.js";
import type { declaredSignalMember } from "./signal-brand.js";
import { packTupleResult } from "./tuple.js";
import {
    TYPE_INVALID,
    TYPE_NONE,
    type TypedClass,
    type TypedEnum,
    typeInterfaces,
    typeName,
    typeParent,
} from "./type.js";
import type { UndeclaredName } from "./undeclared.js";
import {
    fromValue,
    fromValueForDescriptor,
    getBoxedValue,
    inoutValueForBoxedDescriptor,
    intoStaticValue,
    intoValue,
    newValueForType,
    outValueForBoxedDescriptor,
    outValueForDescriptor,
    toCountedArrayValue,
    toStaticValueForType,
    toValue,
    toValueForType,
} from "./value.js";

/** Function invoked when a connected GObject signal is emitted. */
type SignalHandler = (...args: unknown[]) => unknown;
type SignalHandlerId = bigint;
type SignalHandlerReference = { id: SignalHandlerId };
type TrackedSignalConnection = {
    signal: string;
    handler: SignalHandler;
    reference: SignalHandlerReference;
    listener?: SignalHandler;
};
type SignalConnections = {
    bySignal: Map<string, Set<SignalHandlerId>>;
    byId: Map<SignalHandlerId, TrackedSignalConnection>;
};

/** Shape every emission entry has, intersected into lookups so they stay indexable on a generic receiver. */
type SignalEmission = { args: unknown[]; result: unknown };
/**
 * Maps are read by indexed access rather than conditional types, so they resolve against the
 * polymorphic `this` of a subclass body as well as against concrete instances.
 */
type SignalMap<T> = NonNullable<(T & { __signals__?: unknown })["__signals__"]>;
type DeclaredSignalName<T> = keyof SignalMap<T> & string;
/** A signal `T` declares, or one marked with `undeclared`. */
type SignalName<T> = DeclaredSignalName<T> | UndeclaredName;
type SignalBaseName<K extends string> = K extends `${infer TBase}::${string}` ? TBase : K;
type TypedSignalHandler<T, K extends string> = K extends UndeclaredName
    ? SignalHandler
    : SignalMap<T>[SignalBaseName<K> & DeclaredSignalName<T>];
/** Canonical names of the signals that registering `T`'s class or one of its registered ancestors declared. */
type RegisteredSignalName<T> = keyof NonNullable<
    (T & { [declaredSignalMember]?: unknown })[typeof declaredSignalMember]
> &
    string;
type SignalEmitMap<T> = NonNullable<(T & { __signalEmit__?: unknown })["__signalEmit__"]>;
type DeclaredSignalEmitName<T> = keyof SignalEmitMap<T> & string;
/** A signal `T` declares an emission for, or one marked with `undeclared`. */
type SignalEmitName<T> = DeclaredSignalEmitName<T> | UndeclaredName;
type TypedSignalEmission<T, K extends string> = K extends UndeclaredName
    ? SignalEmission
    : SignalEmitMap<T>[K & DeclaredSignalEmitName<T>] & SignalEmission;
type SignalEmitArguments<T, K extends SignalEmitName<T>> = TypedSignalEmission<T, K>["args"];
type SignalEmitResult<T, K extends SignalEmitName<T>> = TypedSignalEmission<T, K>["result"];

type SignalConnector = (instance: object, signal: string, handler: SignalHandler, isAfter?: boolean) => SignalHandlerId;
type SignalEmitter = (instance: object, signal: string, args: unknown[]) => unknown;
type SignalCallback = (signal: string) => CallbackDescriptor;
type SignalDispatch = {
    connect: SignalConnector;
    emit: SignalEmitter;
    callback?: SignalCallback;
    hasUnpackedArguments?: boolean;
};
type SignalDispatchSpec =
    | SignalDispatch
    | {
          callback: SignalCallback;
          emit: SignalEmitter;
          hasUnpackedArguments?: boolean;
      };
type PendingSignalDispatch = {
    ownerType: bigint;
    spec: SignalDispatch;
};

type DeclaredSignalTypes = {
    paramTypes: bigint[];
    staticScopes?: boolean[];
    returnType?: bigint;
};

type SignalTypes = {
    paramTypes: bigint[];
    staticScopes: boolean[];
    returnType: bigint;
};

/** The marshalling and handler that make up a single signal connection. */
type SignalConnectSpec = {
    /**
     * Marshalling for the emission, whose `argDescriptors` lead with the emitter and include the
     * closure's user data slot.
     */
    callback: CallbackDescriptor;
    /** Called on each emission with the signal's own arguments, without the leading emitter. */
    handler: SignalHandler;
    /** When true, run the handler after the class's default handler instead of before it. */
    isAfter: boolean;
    /**
     * When true, the handler receives an array without the argument that holds its length, and the value a
     * `GObject.Value` argument holds instead of the value object, as `future.v3SignalHandlerArguments` asks.
     */
    hasUnpackedArguments?: boolean;
};

type EmitValues = {
    values: ExternalObject<Handle>[];
    reads: (() => unknown)[];
};

/** One argument of a signal emission: how to marshal it, plus the value to marshal. */
type EmitArg = Arg & {
    /**
     * The value to pass for an input or inout argument, or the caller-allocated storage to fill for
     * a caller-allocated output argument; omitted for a plain output argument and for the length of
     * a sized input array, which takes the number of elements the array was encoded with.
     */
    value?: unknown;
};

const connectionTable: WeakMap<object, SignalConnections> = new WeakMap();
const signalDispatchTable: Map<number, SignalDispatch> = new Map();
const pendingSignalDispatches: Map<string, PendingSignalDispatch[]> = new Map();
const gQuarkFromString = bind(LIB, "g_quark_from_string", [stringT("borrowed")], uint32T);
const gSignalParseName = bind(
    LIB,
    "g_signal_parse_name",
    [stringT("borrowed"), gtypeT, refT(uint32T), refT(uint32T), booleanT],
    booleanT,
);
const gSignalName = bind(LIB, "g_signal_name", [uint32T], stringT("borrowed"));
const gSignalQuery = bind(LIB, "g_signal_query", [uint32T, bufferT], voidT);
const SIGNAL_TYPE_STATIC_SCOPE = 1n;
const signalTypesCache: Map<number, SignalTypes> = new Map();
const signalNameCache: Map<bigint, string[]> = new Map();
const gSignalListIds = bind(LIB, "g_signal_list_ids", [gtypeT, refT(uint32T)], sizedArrayT(uint32T, 1, "full"));

const signalTypes = (signalId: number): SignalTypes =>
    signalTypesCache.getOrInsertComputed(signalId, () => {
        const query = alloc(56);
        gSignalQuery(signalId, query);
        const { length, data } = readCountedArray(query, 48, 40, 8);
        const paramTypes = Array.from(
            { length },
            (_, index) => readPointerField(data, biguint64T, index * 8) as bigint,
        );
        const returnType = readPointerField(query, biguint64T, 32) as bigint;
        return {
            paramTypes: paramTypes.map((type) => type & ~SIGNAL_TYPE_STATIC_SCOPE),
            staticScopes: paramTypes.map((type) => (type & SIGNAL_TYPE_STATIC_SCOPE) !== 0n),
            returnType: returnType & ~SIGNAL_TYPE_STATIC_SCOPE,
        };
    });

const gSignalHandlerIsConnected = bind(
    LIB,
    "g_signal_handler_is_connected",
    [objectT("borrowed"), biguint64T],
    booleanT,
);

const gSignalHandlerDisconnect = bind(LIB, "g_signal_handler_disconnect", [objectT("borrowed"), biguint64T], voidT);
const CLOSURE_T = boxedT("GClosure", { sharedLibrary: LIB, getTypeFnName: "g_closure_get_type" });

const gSignalConnectClosure = bind(
    LIB,
    "g_signal_connect_closure",
    [objectT("borrowed"), stringT("borrowed"), CLOSURE_T, booleanT],
    biguint64T,
);

const gSignalOverrideClassClosure = bind(LIB, "g_signal_override_class_closure", [uint32T, gtypeT, CLOSURE_T], voidT);

/** Returns the signal name without its detail suffix (the part after `::`). */
const getSignalBaseName = (signal: string): string => {
    const detailIndex = signal.indexOf("::");

    return detailIndex === -1 ? signal : signal.slice(0, detailIndex);
};

const canonicalSignalName = (signal: string): string => getSignalBaseName(signal).replaceAll("_", "-");

const canonicalDetailedSignalName = (signal: string): string => {
    const detailIndex = signal.indexOf("::");
    const base = canonicalSignalName(signal);

    return detailIndex === -1 ? base : `${base}${signal.slice(detailIndex)}`;
};

function getSignalDetailQuark(signal: string): number {
    const detailIndex = signal.indexOf("::");

    if (detailIndex === -1) {
        return 0;
    }

    return gQuarkFromString(signal.slice(detailIndex + 2)) as number;
}

const isSignalHandlerConnected = (instance: object, handlerId: SignalHandlerId | number): boolean =>
    gSignalHandlerIsConnected(getHandle(instance), handlerId) as boolean;

const trackConnection = (
    instance: object,
    signal: string,
    handler: SignalHandler,
    reference: SignalHandlerReference,
): void => {
    untrackConnection(instance, reference.id);
    const connections = connectionTable.getOrInsertComputed(instance, () => ({
        bySignal: new Map(),
        byId: new Map(),
    }));
    connections.bySignal.getOrInsertComputed(canonicalSignalName(signal), () => new Set()).add(reference.id);
    connections.byId.set(reference.id, { signal: canonicalDetailedSignalName(signal), handler, reference });
};

const untrackConnection = (instance: object, handlerId: SignalHandlerId, reference?: SignalHandlerReference): void => {
    const connections = connectionTable.get(instance);
    const connection = connections?.byId.get(handlerId);

    if (
        connections === undefined ||
        connection === undefined ||
        (reference !== undefined && connection.reference !== reference)
    ) {
        return;
    }

    connections.byId.delete(handlerId);
    const signal = canonicalSignalName(connection.signal);
    const handlerIds = connections.bySignal.get(signal);
    handlerIds?.delete(handlerId);

    if (handlerIds?.size === 0) {
        connections.bySignal.delete(signal);
    }

    if (connections.byId.size === 0) {
        connectionTable.delete(instance);
    }
};

const releaseConnection =
    (receiver: WeakRef<object>, reference: SignalHandlerReference): (() => void) =>
    () => {
        const instance = receiver.deref();

        if (instance !== undefined) {
            untrackConnection(instance, reference.id, reference);
        }
    };

const trackSignalListener = (instance: object, handlerId: SignalHandlerId, handler: SignalHandler): void => {
    const connection = connectionTable.get(instance)?.byId.get(handlerId);

    if (connection !== undefined) {
        connection.listener = handler;
    }
};

const findSignalListener = (instance: object, signal: string, handler: SignalHandler): SignalHandlerId | undefined => {
    const connections = connectionTable.get(instance);
    const handlerIds = connections?.bySignal.get(canonicalSignalName(signal));
    const detailedSignal = canonicalDetailedSignalName(signal);
    let found: SignalHandlerId | undefined;

    for (const handlerId of handlerIds ?? []) {
        const connection = connections?.byId.get(handlerId);

        if (connection?.signal === detailedSignal && connection.listener === handler) {
            found = handlerId;
        }
    }

    return found;
};

const handlerFor = (receiver: WeakRef<object>, reference: SignalHandlerReference): SignalHandler | undefined => {
    const instance = receiver.deref();
    const connection = instance === undefined ? undefined : connectionTable.get(instance)?.byId.get(reference.id);

    return connection?.reference === reference ? connection.handler : undefined;
};

const createSignalDispatcher = (receiver: WeakRef<object>, reference: SignalHandlerReference): SignalHandler =>
    function (this: unknown, ...args): unknown {
        const handler = handlerFor(receiver, reference);

        return handler === undefined ? undefined : Reflect.apply(handler, this, args);
    };

const createClosureDispatcher =
    (receiver: WeakRef<object>, reference: SignalHandlerReference): SignalHandler =>
    (...args): unknown => {
        const handler = handlerFor(receiver, reference);

        return handler === undefined ? undefined : Reflect.apply(handler, null, args.slice(1));
    };

/**
 * Disconnects the handler an instance connected under the given id, and forgets the connection.
 * @param instance Emitter the handler was connected to.
 * @param handlerId Id that the instance's `connect` or `GObject.signalConnect` returned for the handler.
 */
const disconnectSignal = (instance: object, handlerId: SignalHandlerId | number): void => {
    const isConnected = isSignalHandlerConnected(instance, handlerId);
    const trackedHandlerId = typeof handlerId === "bigint" ? handlerId : BigInt(handlerId);
    untrackConnection(instance, trackedHandlerId);

    if (isConnected) {
        gSignalHandlerDisconnect(getHandle(instance), handlerId);
    }
};

const hasLiveConnection = (instance: object, handlerIds: Set<SignalHandlerId>): boolean => {
    let isLive = false;

    for (const handlerId of handlerIds) {
        if (isSignalHandlerConnected(instance, handlerId)) {
            isLive = true;
        } else {
            untrackConnection(instance, handlerId);
        }
    }

    return isLive;
};

function hasSignalListener(instance: object, signals?: string[]): boolean {
    const bySignal = connectionTable.get(instance)?.bySignal;

    if (!bySignal) {
        return false;
    }

    const names = signals === undefined ? bySignal.keys().toArray() : signals.map(canonicalSignalName);

    return names.some((name) => {
        const handlerIds = bySignal.get(name);

        return handlerIds !== undefined && hasLiveConnection(instance, handlerIds);
    });
}

/**
 * The id of the signal that `signal`, with or without a `::detail` suffix, names on `type`, or 0 when GLib's parser
 * rejects it there, as it does an invalid name, an empty detail, or a detail on a signal that takes none.
 */
const signalIdFor = (type: bigint, signal: string): number => {
    const signalId = { value: 0 };
    gSignalParseName(signal, type, signalId, { value: 0 }, true);

    return signalId.value;
};

const ownSignalNames = (type: bigint): string[] => {
    const countRef = { value: 0 };

    return (gSignalListIds(type, countRef) as number[]).map((id) => gSignalName(id) as string);
};

const addSignalNames = (names: Set<string>, type: bigint): void => {
    for (const name of ownSignalNames(type)) {
        names.add(name);
    }
};

const handlerNameFor = (signal: string): string => `on${upperFirst(toCamelIdentifier(signal))}`;

/** The signal a generated `on…` handler prop names on the given type, or `undefined` when it carries none. */
const signalForHandlerName = (type: bigint, handlerName: string): string | undefined =>
    signalNamesFor(type).find((signal) => handlerNameFor(signal) === handlerName);

const buildSignalNames = (type: bigint): string[] => {
    const names: Set<string> = new Set();

    for (let current = type; current !== TYPE_INVALID; current = typeParent(current)) {
        addSignalNames(names, current);

        for (const iface of typeInterfaces(current)) {
            addSignalNames(names, iface);
        }
    }

    return [...names];
};

const signalNamesFor = (type: bigint): string[] => signalNameCache.getOrInsertComputed(type, buildSignalNames);

const getSignalId = (instance: object, signal: string): number => signalIdFor(getInstanceType(instance), signal);

/** Names the handler of `signal` in the error for a result the signal cannot take. */
const handlerLabel = (signal: string): string => `The handler for signal '${canonicalSignalName(signal)}'`;

/**
 * Connects a handler to a GObject signal on an instance and returns the handler id. The handler is disconnected once
 * the instance's JavaScript object is garbage-collected.
 * @param instance Emitter to connect to.
 * @param signal Signal name, optionally including a `::detail` suffix.
 * @param spec Callback descriptor, handler function, whether to run after the default handler, and whether the handler
 * receives unpacked arguments.
 */
function connectSignal(instance: object, signal: string, spec: SignalConnectSpec): SignalHandlerId {
    const { callback, handler, isAfter, hasUnpackedArguments } = spec;
    const receiver = new WeakRef(instance);
    const reference: SignalHandlerReference = { id: 0n };
    const kind = hasUnpackedArguments === true ? "unpacked-signal" : "signal";
    const wrapped = wrapCallback(createSignalDispatcher(receiver, reference), callback, kind);
    const type: bigint = (instance as TypedClass).__type__;
    const key = `${String(type)}\0${getSignalBaseName(signal)}`;
    const closure = newCCallbackClosure(
        key,
        { ...callback, name: handlerLabel(signal) },
        wrapped,
        releaseConnection(receiver, reference),
    );
    const handlerId = gSignalConnectClosure(getHandle(instance), signal, closure, isAfter) as SignalHandlerId;
    reference.id = handlerId;
    addWrapperHandler(getHandle(instance), handlerId);
    trackConnection(instance, signal, handler, reference);

    return handlerId;
}

/** Whether a default handler of a signal borrows an emitter that has no wrapper, as that of a disposal signal does. */
const borrowsEmitter = (signalId: number): boolean => {
    const signal = gSignalName(signalId) as string;
    const emitter = signalDispatchForId(signalId, signal)?.callback?.(signal).argDescriptors[0];

    return emitter?.kind === "object" && emitter.isCallScoped === true;
};

/**
 * Makes a function the default handler of a signal for the instances of `type`.
 * @param type Type or class to override the handler for.
 * @param signalId Id of the signal.
 * @param handler Function that receives the emitter as `this` and the signal's arguments.
 */
function overrideSignalClassClosure(
    type: bigint | AnyClass<TypedClass> | TypedEnum,
    signalId: number,
    handler: SignalHandler,
): void {
    const signal = gSignalName(signalId) as string;
    const gtype = coerceGType(type);
    const dispatch = signalDispatchForId(signalId, signal);
    const callback = dispatch?.callback?.(signal);
    const closure =
        callback === undefined
            ? newSignalClosure(
                  (...args: unknown[]) => handler.apply(args[0], args.slice(1)),
                  handlerLabel(signal),
                  signalTypes(signalId).staticScopes,
              )
            : newCCallbackClosure(
                  `${String(gtype)}\0${signal}`,
                  { ...callback, name: handlerLabel(signal) },
                  wrapCallback(
                      handler,
                      callback,
                      dispatch?.hasUnpackedArguments === true ? "unpacked-signal-class" : "signal-class",
                  ),
              );
    gSignalOverrideClassClosure(signalId, gtype, closure);
}

function connectClosureSignal(
    instance: object,
    signal: string,
    handler: SignalHandler,
    isAfter: boolean,
): SignalHandlerId {
    const receiver = new WeakRef(instance);
    const reference: SignalHandlerReference = { id: 0n };
    const closure = newSignalClosure(
        createClosureDispatcher(receiver, reference),
        handlerLabel(signal),
        signalTypes(getSignalId(instance, signal)).staticScopes,
        releaseConnection(receiver, reference),
    );
    const handlerId = gSignalConnectClosure(getHandle(instance), signal, closure, isAfter) as SignalHandlerId;
    reference.id = handlerId;
    addWrapperHandler(getHandle(instance), handlerId);
    trackConnection(instance, signal, handler, reference);

    return handlerId;
}

function emitDeclaredSignal(instance: object, signal: string, types: DeclaredSignalTypes, args: unknown[]): unknown {
    const { paramTypes, staticScopes, returnType } = types;

    if (args.length !== paramTypes.length) {
        throw new TypeError(
            `emit: signal '${signal}' takes ${String(paramTypes.length)} arguments, got ${String(args.length)}`,
        );
    }

    const signalId = getSignalId(instance, signal);
    const detail = getSignalDetailQuark(signal);
    const values = [toValue(objectT("full"), instance)];
    const rejectArgument = emitRejection(signal, [], emitDeclaredSignal);

    for (const [index, paramType] of paramTypes.entries()) {
        const value = newValueForType(paramType);
        const into = staticScopes?.[index] === true ? intoStaticValue : intoValue;

        try {
            into(value, args[index]);
        } catch (error) {
            throw rejectArgument(index, error);
        }
        values.push(value);
    }

    if (returnType === undefined) {
        gSignalEmitv(values, signalId, detail, undefined);

        return undefined;
    }

    const returnValue = newValueForType(returnType);
    gSignalEmitv(values, signalId, detail, returnValue);

    return fromValue(returnValue);
}

const createEmitValue = (
    arg: EmitArg,
    type: bigint,
    isStaticScope: boolean,
): { value: ExternalObject<Handle>; read?: () => unknown } => {
    if (!isOutputArg(arg)) {
        return {
            value: isStaticScope
                ? toStaticValueForType(arg.type, arg.value, type)
                : toValueForType(arg.type, arg.value, type, true),
        };
    }

    if (isCallerAllocatedArg(arg)) {
        if (isInoutArg(arg)) {
            return { value: inoutValueForBoxedDescriptor(arg.type, arg.value as object) };
        }

        const value = outValueForBoxedDescriptor(arg.type, arg.value as object);

        return { value, read: () => getBoxedValue(value) };
    }

    return isInoutArg(arg) ? outValueForDescriptor(arg.type, arg.value) : outValueForDescriptor(arg.type);
};

const encoder = new TextEncoder();

const integerValue = (value: unknown): number => (typeof value === "number" ? value : Number.NaN);

/**
 * Refuses an emission that passes a string together with a length that runs past the end of it, as a call to a
 * function taking the same arguments does.
 */
const assertStringLengths = (args: EmitArg[], rejectArgument: ArgumentRejection): void => {
    for (const { type, value } of args) {
        const text = typeof value === "string" ? value : "";

        for (const { index, unit, wholeString, offsetIndex } of type.kind === "string" ? (type.lengths ?? []) : []) {
            const extent = unit === "characters" ? [...text].length : encoder.encode(text).length;
            const length = integerValue(args[index]?.value);
            const offset = offsetIndex == null ? 0 : integerValue(args[offsetIndex]?.value);
            const isWhole = wholeString === "negative" || (wholeString === "minusOne" && length === -1);
            const fits =
                length < 0 ? isWhole && offset >= 0 && offset <= extent : offset >= 0 && offset + length <= extent;

            if (!fits) {
                throw rejectArgument(
                    index,
                    new RangeError(
                        `a length of ${String(length)} from ${String(offset)} runs past a string of ${String(extent)}`,
                    ),
                );
            }
        }
    }
};

/** Refuses an emission that leaves out an argument the signal requires, as a call to a function taking it does. */
const assertRequiredArgs = (args: EmitArg[], rejectArgument: ArgumentRejection): void => {
    for (const [index, arg] of args.entries()) {
        if (isMissingArg(arg, arg.value)) {
            throw rejectArgument(index, new TypeError("Missing required argument"));
        }
    }
};

/** Names the emission of `signal` in the error for an argument it rejects, as a function call names its symbol. */
const emitRejection = (
    signal: string,
    args: readonly Arg[],
    entry: (...inputs: never[]) => unknown,
): ArgumentRejection => argumentRejection(`emit: signal '${signal}'`, args, entry);

const sizedInputLength = (arg: EmitArg): number | undefined =>
    !isOutputArg(arg) && arg.type.kind === "array" && arg.type.arrayKind === "sized"
        ? arg.type.sizeParamIndex
        : undefined;

const createEmitArrayValue = (
    arg: EmitArg,
    type: bigint,
    counts: Map<number, number>,
): ExternalObject<Handle> | undefined => {
    const lengthIndex = sizedInputLength(arg);

    if (lengthIndex === undefined || arg.type.kind !== "array") {
        return undefined;
    }

    const { value, count } = toCountedArrayValue(arg.type, arg.value, type);
    const shared = counts.get(lengthIndex);

    if (shared !== undefined && shared !== count) {
        throw new RangeError(
            `arrays that share one count must have the same length, got ${String(shared)} and ${String(count)}`,
        );
    }
    counts.set(lengthIndex, count);

    return value;
};

const collectEmitValues = (
    instance: object,
    args: EmitArg[],
    paramTypes: bigint[],
    staticScopes: boolean[],
    rejectArgument: ArgumentRejection,
): EmitValues => {
    const collected: EmitValues = { values: [toValue(objectT("full"), instance)], reads: [] };

    if (args.length !== paramTypes.length) {
        throw new TypeError(`emit: signal takes ${String(paramTypes.length)} arguments, got ${String(args.length)}`);
    }

    assertRequiredArgs(args, rejectArgument);
    assertStringLengths(args, rejectArgument);
    const lengthIndices = new Set(args.map(sizedInputLength));
    const counts = new Map<number, number>();
    const typedArgs = args.map((arg, index) => {
        const type = paramTypes[index];
        if (type === undefined) throw new TypeError("emit: missing native signal argument type");

        try {
            return { arg, type, array: createEmitArrayValue(arg, type, counts) };
        } catch (error) {
            throw rejectArgument(index, error);
        }
    });

    for (const [index, { arg, type, array }] of typedArgs.entries()) {
        if (array !== undefined) {
            collected.values.push(array);
        } else if (lengthIndices.has(index)) {
            collected.values.push(toValueForType(arg.type, counts.get(index) ?? 0, type));
        } else {
            try {
                const { value, read } = createEmitValue(arg, type, staticScopes[index] === true);
                collected.values.push(value);

                if (read) {
                    collected.reads.push(read);
                }
            } catch (error) {
                throw rejectArgument(index, error);
            }
        }
    }

    return collected;
};

const readEmitOutputs = (reads: (() => unknown)[]): unknown[] => reads.map((read) => read());

/**
 * Emits a signal on an instance with the given arguments and returns its result
 * combined with any output-argument values. A boxed argument whose parameter type carries
 * `G_SIGNAL_TYPE_STATIC_SCOPE` goes to the handlers by reference, so their changes reach the caller's
 * record; other boxed arguments go as copies, as `g_signal_emit` passes them. A required argument that is `null` or
 * `undefined` throws a `TypeError`, as it does in a function call, and the error for an argument the emission rejects
 * names the signal and the argument.
 * @param instance Emitter to emit the signal on.
 * @param signal Signal name, optionally including a `::detail` suffix.
 * @param args Arguments to pass, including output and inout arguments.
 * @param returns Descriptor for the signal's return value, omitted when it returns void.
 */
function emitSignal(instance: object, signal: string, args: EmitArg[], returns?: Descriptor): unknown {
    const signalId = getSignalId(instance, signal);
    const detail = getSignalDetailQuark(signal);
    const { paramTypes, staticScopes, returnType } = signalTypes(signalId);
    const { values, reads } = collectEmitValues(
        instance,
        args,
        paramTypes,
        staticScopes,
        emitRejection(signal, args, emitSignal),
    );

    if (returns === undefined) {
        gSignalEmitv(values, signalId, detail, undefined);

        return packTupleResult(readEmitOutputs(reads), undefined, false);
    }

    const returnValue = newValueForType(returnType);
    gSignalEmitv(values, signalId, detail, returnValue);
    const result = fromValueForDescriptor(returns, returnValue);

    return packTupleResult(readEmitOutputs(reads), result, true);
}

const createSignalDispatch = (spec: SignalDispatchSpec): SignalDispatch => {
    if ("connect" in spec) {
        return spec;
    }

    return {
        ...spec,
        connect(instance, signal, handler, isAfter): SignalHandlerId {
            return connectSignal(instance, signal, {
                callback: spec.callback(signal),
                handler,
                isAfter: isAfter ?? false,
                hasUnpackedArguments: spec.hasUnpackedArguments === true,
            });
        },
    };
};

function installSignalDispatch(klass: AnyClass, names: readonly string[], spec: SignalDispatchSpec): void {
    const ownerType = getClassType(klass);
    const dispatch = createSignalDispatch(spec);

    for (const rawName of names) {
        const name = canonicalSignalName(rawName);
        pendingSignalDispatches.getOrInsertComputed(name, () => []).push({ ownerType, spec: dispatch });
    }
}

const resolvePendingSignalDispatch = (signalId: number, name: string): SignalDispatch | undefined => {
    const pending = pendingSignalDispatches.get(name) ?? [];

    for (let index = pending.length - 1; index >= 0; index -= 1) {
        const entry = pending[index];

        if (
            entry !== undefined &&
            entry.ownerType !== TYPE_INVALID &&
            signalIdFor(entry.ownerType, name) === signalId
        ) {
            signalDispatchTable.set(signalId, entry.spec);

            return entry.spec;
        }
    }

    return undefined;
};

const signalDispatchForId = (signalId: number, name: string): SignalDispatch | undefined =>
    signalDispatchTable.get(signalId) ?? resolvePendingSignalDispatch(signalId, name);

/** Whether the handlers of `signal` on `instance` return a value to the code that emits it. */
const signalReturnsValue = (instance: object, signal: string): boolean =>
    signalTypes(getSignalId(instance, signal)).returnType !== TYPE_NONE;

const queriedSignalTypes = (instance: object, signal: string): DeclaredSignalTypes => {
    const { paramTypes, staticScopes, returnType } = signalTypes(getSignalId(instance, signal));

    return returnType === TYPE_NONE ? { paramTypes, staticScopes } : { paramTypes, staticScopes, returnType };
};

/**
 * Connects and emits a signal no generated class or registered subclass describes, such as one a GStreamer plugin
 * registers at run time, through the types `g_signal_query` reports: a handler receives each argument as
 * `GObject.Value` reads it, and an emission takes one value for each of the signal's parameters.
 */
const undeclaredSignalDispatch: SignalDispatch = {
    connect: (instance, signal, handler, isAfter) => connectClosureSignal(instance, signal, handler, isAfter ?? false),
    emit: (instance, signal, args) => emitDeclaredSignal(instance, signal, queriedSignalTypes(instance, signal), args),
};

const signalDispatchFor = (instance: object, signal: string): SignalDispatch | undefined => {
    const name = canonicalSignalName(signal);
    const instanceType = getInstanceType(instance);

    if (instanceType === TYPE_INVALID) {
        return undefined;
    }

    const signalId = signalIdFor(instanceType, signal);

    if (signalId === 0) {
        return undefined;
    }

    return signalDispatchForId(signalId, name) ?? undeclaredSignalDispatch;
};

const unknownSignalError = (operation: string, instance: object, signal: string): TypeError => {
    const instanceType = getInstanceType(instance);
    const owner = instanceType === TYPE_INVALID ? null : typeName(instanceType);

    return new TypeError(`${operation}: unknown signal '${signal}' on ${owner ?? "a non-GObject value"}`);
};

const connectDispatcherFor = (instance: object, signal: string): SignalConnector => {
    const dispatch = signalDispatchFor(instance, signal);

    if (dispatch === undefined) {
        throw unknownSignalError("connectSignal", instance, signal);
    }

    return dispatch.connect;
};

const emitDispatcherFor = (instance: object, signal: string): SignalEmitter => {
    const dispatch = signalDispatchFor(instance, signal);

    if (dispatch === undefined) {
        throw unknownSignalError("emitSignal", instance, signal);
    }

    return dispatch.emit;
};

const signalConnect: <T extends object, K extends SignalName<NoInfer<T>>>(
    instance: T,
    signal: K,
    handler: TypedSignalHandler<NoInfer<T>, K>,
    isAfter?: boolean,
) => SignalHandlerId = connectSignalByName;

function connectSignalByName(instance: object, signal: string, handler: unknown, isAfter?: boolean): SignalHandlerId {
    return connectDispatcherFor(instance, signal)(instance, signal, handler as SignalHandler, isAfter);
}

function emitSignalByName(instance: object, signal: string, args: unknown[]): unknown {
    return emitDispatcherFor(instance, signal)(instance, signal, args);
}

const signalEmit: <T extends object, K extends SignalEmitName<NoInfer<T>>>(
    instance: T,
    signal: K,
    ...args: SignalEmitArguments<NoInfer<T>, K>
) => SignalEmitResult<NoInfer<T>, K> = (instance, signal, ...args) => emitSignalByName(instance, signal, args);

export {
    borrowsEmitter,
    canonicalSignalName,
    signalForHandlerName,
    getSignalBaseName,
    signalIdFor,
    connectClosureSignal,
    connectSignal,
    connectSignalByName,
    type DeclaredSignalTypes,
    disconnectSignal,
    emitDeclaredSignal,
    emitSignal,
    emitSignalByName,
    findSignalListener,
    hasSignalListener,
    installSignalDispatch,
    overrideSignalClassClosure,
    type RegisteredSignalName,
    signalConnect,
    signalEmit,
    signalReturnsValue,
    type SignalEmitArguments,
    type SignalEmitName,
    type SignalEmitResult,
    type SignalHandler,
    type SignalHandlerId,
    type TypedSignalHandler,
    type SignalMap,
    type SignalName,
    trackSignalListener,
};
