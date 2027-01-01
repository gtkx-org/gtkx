import { type AnyClass, toCamelIdentifier, upperFirst } from "@gtkx/utils";
import type { ArgumentRejection } from "./call.js";
import type { Descriptor } from "./descriptor-types.js";
import type { declaredSignalMember } from "./signal-brand.js";
import type { UndeclaredName } from "./undeclared.js";
import { type Arg, argumentRejection, isCallerAllocatedArg, isInoutArg, isMissingArg, isOutputArg } from "./arg.js";
import { bind } from "./bind.js";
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
import {
    addWrapperHandler,
    alloc,
    emitSignal as gSignalEmitv,
    type ExternalObject,
    type Handle,
    readCountedArray,
} from "./native.js";
import { coerceGType, getClassType, getHandle, getInstanceType } from "./registry.js";
import { encodeEnum } from "./scalar-plan.js";
import { packTupleResult } from "./tuple.js";
import {
    TYPE_ENUM,
    TYPE_INVALID,
    TYPE_NONE,
    type TypedClass,
    type TypedEnum,
    typeFundamental,
    typeInterfaces,
    typeName,
    typeParent,
} from "./type.js";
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
type SignalHandlerReference = { id: SignalHandlerId; receiver: WeakRef<object>; held?: object };

type TrackedSignalConnection = {
    signal: string;
    handler: SignalHandler;
    reference: SignalHandlerReference;
    listener?: SignalHandler;
};

type RunningHandler = { instance: object; signal: string };

type DispatcherConnection = Omit<TrackedSignalConnection, "listener"> & {
    dispatcher: SignalHandler;
    closure: ExternalObject<Handle>;
    isAfter: boolean;
};

/** Members every emission entry has, intersected into lookups so they stay indexable on a generic receiver. */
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

type SignalConnectSpec = {
    callback: CallbackDescriptor;
    handler: SignalHandler;
    isAfter: boolean;
    hasUnpackedArguments?: boolean;
};

type EmitValue = {
    value: ExternalObject<Handle>;
    read?: () => unknown;
};

type EmitValues = {
    values: ExternalObject<Handle>[];
    reads: (() => unknown)[];
};

type StringLength = NonNullable<Extract<Descriptor, { kind: "string" }>["lengths"]>[number];

type EmitArg = Arg & {
    value?: unknown;
};

type TypedEmitArg = {
    arg: EmitArg;
    type: bigint;
    array: ExternalObject<Handle> | undefined;
};

const connectionTable: WeakMap<object, Map<SignalHandlerId, TrackedSignalConnection>> = new WeakMap();
const runningHandlers: RunningHandler[] = [];

const dispatcherRegistry: FinalizationRegistry<SignalHandlerReference> = new FinalizationRegistry((reference) => {
    const instance = reference.receiver.deref();

    if (instance !== undefined) {
        untrackConnection(instance, reference.id, reference);
    }
});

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
const encoder = new TextEncoder();

const undeclaredSignalDispatch: SignalDispatch = {
    connect: (instance, signal, handler, isAfter) => connectClosureSignal(instance, signal, handler, isAfter ?? false),
    emit: (instance, signal, args) => emitDeclaredSignal(instance, signal, queriedSignalTypes(instance, signal), args),
};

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
    connectionTable.getOrInsertComputed(instance, () => new Map()).set(reference.id, { signal, handler, reference });
};

const untrackConnection = (instance: object, handlerId: SignalHandlerId, reference?: SignalHandlerReference): void => {
    const connections = connectionTable.get(instance);

    if (reference === undefined || connections?.get(handlerId)?.reference === reference) {
        connections?.delete(handlerId);
    }
};

const trackSignalListener = (instance: object, handlerId: SignalHandlerId, handler: SignalHandler): void => {
    const connection = connectionTable.get(instance)?.get(handlerId);

    if (connection !== undefined) {
        connection.listener = handler;
    }
};

const holdReceiver = (instance: object, handlerId: SignalHandlerId): void => {
    const reference = connectionTable.get(instance)?.get(handlerId)?.reference;

    if (reference !== undefined) {
        reference.held = instance;
    }
};

const findSignalListener = (instance: object, signal: string, handler: SignalHandler): SignalHandlerId | undefined => {
    const detailedSignal = canonicalDetailedSignalName(signal);
    let found: SignalHandlerId | undefined;

    for (const [handlerId, connection] of connectionTable.get(instance) ?? []) {
        if (connection.listener === handler && canonicalDetailedSignalName(connection.signal) === detailedSignal) {
            found = handlerId;
        }
    }

    return found;
};

const runHandler = (reference: SignalHandlerReference, receiver: unknown, args: unknown[]): unknown => {
    const instance = reference.receiver.deref();
    const connection = instance === undefined ? undefined : connectionTable.get(instance)?.get(reference.id);

    if (instance === undefined || connection?.reference !== reference) {
        return undefined;
    }

    runningHandlers.push({ instance, signal: connection.signal });

    try {
        return Reflect.apply(connection.handler, receiver, args);
    } finally {
        runningHandlers.pop();
    }
};

const isRunningHandler = (test: (instance: object, signal: string) => boolean): boolean =>
    runningHandlers.some(({ instance, signal }) => test(instance, canonicalSignalName(signal)));

const createSignalDispatcher = (reference: SignalHandlerReference): SignalHandler =>
    function (this: unknown, ...args): unknown {
        return runHandler(reference, this, args);
    };

const createClosureDispatcher =
    (reference: SignalHandlerReference): SignalHandler =>
    (...args): unknown =>
        runHandler(reference, null, args.slice(1));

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

function hasSignalListener(instance: object, signals?: string[]): boolean {
    const names = signals?.map(canonicalSignalName);

    for (const [handlerId, { signal }] of connectionTable.get(instance) ?? []) {
        const isIncluded = names === undefined || names.includes(canonicalSignalName(signal));

        if (isIncluded && isSignalHandlerConnected(instance, handlerId)) {
            return true;
        }
    }

    return false;
}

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

/** The signal a generated `on…` handler prop names on the given type, or `undefined` when it has none. */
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
const handlerLabel = (signal: string): string => `The handler for signal '${canonicalSignalName(signal)}'`;

function connectDispatcher(instance: object, connection: DispatcherConnection): SignalHandlerId {
    const { signal, handler, reference, dispatcher, closure, isAfter } = connection;
    dispatcherRegistry.register(dispatcher, reference);
    const handlerId = gSignalConnectClosure(getHandle(instance), signal, closure, isAfter) as SignalHandlerId;
    reference.id = handlerId;
    addWrapperHandler(getHandle(instance), handlerId);
    trackConnection(instance, signal, handler, reference);

    return handlerId;
}

function connectSignal(instance: object, signal: string, spec: SignalConnectSpec): SignalHandlerId {
    const { callback, handler, isAfter, hasUnpackedArguments } = spec;
    const reference: SignalHandlerReference = { id: 0n, receiver: new WeakRef(instance) };
    const dispatcher = createSignalDispatcher(reference);
    const kind = hasUnpackedArguments === true ? "unpacked-signal" : "signal";
    const closure = newCCallbackClosure(callback, wrapCallback(dispatcher, callback, kind), handlerLabel(signal));

    return connectDispatcher(instance, { signal, handler, reference, dispatcher, closure, isAfter });
}

const borrowsEmitter = (signalId: number): boolean => {
    const signal = gSignalName(signalId) as string;
    const emitter = signalDispatchForId(signalId, signal)?.callback?.(signal).argDescriptors[0];

    return emitter?.kind === "object" && emitter.isCallScoped === true;
};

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
                  callback,
                  wrapCallback(
                      handler,
                      callback,
                      dispatch?.hasUnpackedArguments === true ? "unpacked-signal-class" : "signal-class",
                  ),
                  handlerLabel(signal),
              );

    gSignalOverrideClassClosure(signalId, gtype, closure);
}

function connectClosureSignal(
    instance: object,
    signal: string,
    handler: SignalHandler,
    isAfter: boolean,
): SignalHandlerId {
    const reference: SignalHandlerReference = { id: 0n, receiver: new WeakRef(instance) };
    const dispatcher = createClosureDispatcher(reference);

    const closure = newSignalClosure(
        dispatcher,
        handlerLabel(signal),
        signalTypes(getSignalId(instance, signal)).staticScopes,
    );

    return connectDispatcher(instance, { signal, handler, reference, dispatcher, closure, isAfter });
}

const toEmitted = (type: bigint, value: unknown): unknown =>
    typeFundamental(type) === TYPE_ENUM ? encodeEnum(type, value) : value;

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
            into(value, toEmitted(paramType, args[index]));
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

const createEmitValue = (arg: EmitArg, type: bigint, isStaticScope: boolean): EmitValue => {
    if (!isOutputArg(arg)) {
        const value = toEmitted(type, arg.value);

        return {
            value: isStaticScope
                ? toStaticValueForType(arg.type, value, type)
                : toValueForType(arg.type, value, type, true),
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

const integerValue = (value: unknown): number => (typeof value === "number" ? value : Number.NaN);

const isWholeStringLength = ({ wholeString }: StringLength, length: number): boolean =>
    wholeString === "negative" || (wholeString === "minusOne" && length === -1);

const assertStringLength = (
    lengthArg: StringLength,
    text: string,
    args: EmitArg[],
    rejectArgument: ArgumentRejection,
): void => {
    const { index, unit, offsetIndex } = lengthArg;
    const extent = unit === "characters" ? [...text].length : encoder.encode(text).length;
    const length = integerValue(args[index]?.value);
    const offset = offsetIndex == null ? 0 : integerValue(args[offsetIndex]?.value);
    const doesFit = length < 0 ? isWholeStringLength(lengthArg, length) && offset <= extent : offset + length <= extent;

    if (!(offset >= 0 && doesFit)) {
        throw rejectArgument(
            index,
            new RangeError(
                `a length of ${String(length)} from ${String(offset)} runs past a string of ${String(extent)}`,
            ),
        );
    }
};

const assertStringLengths = (args: EmitArg[], rejectArgument: ArgumentRejection): void => {
    for (const { type, value } of args) {
        if (type.kind !== "string" || type.lengths === undefined) {
            continue;
        }

        const text = typeof value === "string" ? value : "";

        for (const lengthArg of type.lengths) {
            assertStringLength(lengthArg, text, args, rejectArgument);
        }
    }
};

const assertRequiredArgs = (args: EmitArg[], rejectArgument: ArgumentRejection): void => {
    for (const [index, arg] of args.entries()) {
        if (isMissingArg(arg, arg.value)) {
            throw rejectArgument(index, new TypeError("Missing required argument"));
        }
    }
};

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

const typedEmitArgs = (
    args: EmitArg[],
    paramTypes: bigint[],
    counts: Map<number, number>,
    rejectArgument: ArgumentRejection,
): TypedEmitArg[] =>
    args.map((arg, index) => {
        const type = paramTypes[index];

        if (type === undefined) {
            throw new TypeError("emit: missing native signal argument type");
        }

        try {
            return { arg, type, array: createEmitArrayValue(arg, type, counts) };
        } catch (error) {
            throw rejectArgument(index, error);
        }
    });

const emitValueFor = (
    { arg, type }: TypedEmitArg,
    index: number,
    isStaticScope: boolean,
    rejectArgument: ArgumentRejection,
): EmitValue => {
    try {
        return createEmitValue(arg, type, isStaticScope);
    } catch (error) {
        throw rejectArgument(index, error);
    }
};

const collectEmitValues = (
    instance: object,
    args: EmitArg[],
    { paramTypes, staticScopes }: SignalTypes,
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

    for (const [index, typedArg] of typedEmitArgs(args, paramTypes, counts, rejectArgument).entries()) {
        const { arg, type, array } = typedArg;

        if (array !== undefined) {
            collected.values.push(array);
        } else if (lengthIndices.has(index)) {
            collected.values.push(toValueForType(arg.type, counts.get(index) ?? 0, type));
        } else {
            const { value, read } = emitValueFor(typedArg, index, staticScopes[index] === true, rejectArgument);
            collected.values.push(value);

            if (read) {
                collected.reads.push(read);
            }
        }
    }

    return collected;
};

const readEmitOutputs = (reads: (() => unknown)[]): unknown[] => reads.map((read) => read());

function emitSignal(instance: object, signal: string, args: EmitArg[], returns?: Descriptor): unknown {
    const signalId = getSignalId(instance, signal);
    const detail = getSignalDetailQuark(signal);
    const types = signalTypes(signalId);
    const { values, reads } = collectEmitValues(instance, args, types, emitRejection(signal, args, emitSignal));

    if (returns === undefined) {
        gSignalEmitv(values, signalId, detail, undefined);

        return packTupleResult(readEmitOutputs(reads), undefined, false);
    }

    const returnValue = newValueForType(types.returnType);
    gSignalEmitv(values, signalId, detail, returnValue);
    const result = fromValueForDescriptor(returns, returnValue);

    return packTupleResult(readEmitOutputs(reads), result, true);
}

const createSignalDispatch = (spec: SignalDispatchSpec): SignalDispatch => {
    if ("connect" in spec) {
        return spec;
    }

    const callbacks: Map<string, CallbackDescriptor> = new Map();

    const callback: SignalCallback = (signal) =>
        callbacks.getOrInsertComputed(canonicalSignalName(signal), (name) => spec.callback(name));

    return {
        ...spec,
        callback,
        connect(instance, signal, handler, isAfter): SignalHandlerId {
            return connectSignal(instance, signal, {
                callback: callback(signal),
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

const signalReturnsValue = (instance: object, signal: string): boolean =>
    signalTypes(getSignalId(instance, signal)).returnType !== TYPE_NONE;

const queriedSignalTypes = (instance: object, signal: string): DeclaredSignalTypes => {
    const { paramTypes, staticScopes, returnType } = signalTypes(getSignalId(instance, signal));

    return returnType === TYPE_NONE ? { paramTypes, staticScopes } : { paramTypes, staticScopes, returnType };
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
    signalNamesFor,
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
    holdReceiver,
    hasSignalListener,
    isRunningHandler,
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
