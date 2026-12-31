import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getSignalBaseName, offSignal, onSignal, type SignalHandler } from "@gtkx/runtime";
import { getObjectProperty, signalReturnsValue } from "@gtkx/runtime/internal";
import { toCamelIdentifier } from "@gtkx/utils";
import { isReadableProperty, type TypeInfo, typeInfoFor } from "./metadata.js";
import { type Dispatch, type HandlerRecord, isFromCurrentRender, isUncommitted, type SignalTarget } from "./node.js";

type NotifyBinding = { property: string | null };
type PendingWrite = string | null | typeof CHILD_PLACEMENT;
type EndSignals = { names: ReadonlySet<string>; last: string };
type NewHandler = Pick<HandlerRecord, "signal" | "handler" | "isBlockable"> & { isAfter?: boolean };
type QueuedSignal = { record: HandlerRecord; deliver: () => unknown };

const NOTIFY_SIGNAL = "notify";
const NOTIFY_DETAIL_PREFIX = "notify::";
const CHILD_PLACEMENT = Symbol("child placement");
const SHUTDOWN_SIGNALS: EndSignals = { names: new Set(["shutdown"]), last: "shutdown" };
const DRAG_END_SIGNALS: EndSignals = { names: new Set(["drag-cancel", "drag-end"]), last: "drag-end" };

const PREEDIT_END_SIGNALS: EndSignals = {
    names: new Set(["commit", "preedit-changed", "preedit-end"]),
    last: "preedit-end",
};

const pendingWrites: PendingWrite[] = [];
const queuedNotifies: Map<HandlerRecord, Map<string, () => unknown>> = new Map();
const queuedSignals: QueuedSignal[] = [];
const heldNotifies: WeakMap<SignalTarget, Map<HandlerRecord, Map<string, () => unknown>>> = new WeakMap();
const valuesBeforePlacement: Map<HandlerRecord, unknown> = new Map();
const canonicalNames: Map<string, string> = new Map();
const retainedHandlers: Set<HandlerRecord> = new Set();
const silencedHandlers: Set<HandlerRecord> = new Set();
const insertedHandlers: Set<HandlerRecord> = new Set();
let isFlushScheduled = false;
let renderingDepth = 0;

const isRendering = (): boolean => renderingDepth > 0;
const isApplyingWrite = (): boolean => pendingWrites.length > 0;
const canonicalName = (property: string): string => canonicalNames.getOrInsertComputed(property, toCamelIdentifier);

const runWrite = <T>(pending: PendingWrite, write: () => T): T => {
    pendingWrites.push(typeof pending === "string" ? canonicalName(pending) : pending);

    try {
        return write();
    } finally {
        pendingWrites.pop();
    }
};

const applyWrite: <T>(property: string, write: () => T) => T = runWrite;

const applyMutation = <T>(write: () => T): T => runWrite(null, write);

const whileRendering = <T>(render: () => T): T => {
    renderingDepth += 1;

    try {
        return render();
    } finally {
        renderingDepth -= 1;
    }
};

const whileMarked = (marked: Set<HandlerRecord>, targets: readonly SignalTarget[], change: () => void): void => {
    const records = targets.flatMap((target) => [...target.handlers.values()]);

    for (const record of records) {
        marked.add(record);
    }

    try {
        change();
    } finally {
        for (const record of records) {
            marked.delete(record);
        }
    }
};

const whileSilenced = (targets: readonly SignalTarget[], change: () => void): void => {
    whileMarked(silencedHandlers, targets, change);
};

const whileInserting = (targets: readonly SignalTarget[], attach: () => void): void => {
    whileMarked(insertedHandlers, targets, attach);
};

const notifyBindingFor = (signal: string): NotifyBinding | null => {
    if (signal === NOTIFY_SIGNAL) {
        return { property: null };
    }

    if (!signal.startsWith(NOTIFY_DETAIL_PREFIX)) {
        return null;
    }

    return { property: canonicalName(signal.slice(NOTIFY_DETAIL_PREFIX.length)) };
};

const notifiedProperty = (notify: NotifyBinding, args: unknown[]): string | null => {
    if (notify.property !== null) {
        return notify.property;
    }

    const [pspec] = args;

    return pspec instanceof GObject.ParamSpec ? canonicalName(pspec.getName()) : null;
};

const isBlockableSignal = (info: TypeInfo, signal: string): boolean =>
    info.userEventSignals.has(getSignalBaseName(signal));

const invokeHandler = (record: HandlerRecord, notify: NotifyBinding | null, args: unknown[]): unknown => {
    const property = notify?.property ?? null;

    return property === null
        ? record.handler(...args, record.object)
        : record.handler(getObjectProperty(record.object, property), record.object);
};

const queuePlacementNotify = (record: HandlerRecord, property: string, deliver: () => unknown): void => {
    queuedNotifies.getOrInsertComputed(record, () => new Map()).set(property, deliver);
};

const dropQueuedNotify = (record: HandlerRecord, property: string): void => {
    queuedNotifies.get(record)?.delete(property);
};

const isUnchangedSincePlacement = (record: HandlerRecord, property: string): boolean =>
    valuesBeforePlacement.has(record) &&
    Object.is(valuesBeforePlacement.get(record), getObjectProperty(record.object, property));

const isConnected = (record: HandlerRecord): boolean =>
    record.owner.handlers.values().some((connected) => connected === record);

const flushQueuedNotifies = (): void => {
    isFlushScheduled = false;
    const signals = queuedSignals.splice(0);

    const deliveries = [...queuedNotifies].flatMap(([record, byProperty]) =>
        [...byProperty]
            .filter(([property]) => !isUnchangedSincePlacement(record, property))
            .map(([, deliver]) => deliver),
    );

    queuedNotifies.clear();
    valuesBeforePlacement.clear();

    for (const { record, deliver } of signals) {
        if (isConnected(record)) {
            deliver();
        }
    }

    for (const deliver of deliveries) {
        deliver();
    }
};

const recordValuesBeforePlacement = (target: SignalTarget): void => {
    const info = typeInfoFor(target.typeName);

    for (const record of target.handlers.values()) {
        const property = notifyBindingFor(record.signal)?.property ?? null;

        if (property !== null && !valuesBeforePlacement.has(record) && isReadableProperty(info, property)) {
            valuesBeforePlacement.set(record, getObjectProperty(record.object, property));
        }
    }
};

const applyPlacement = <T>(target: SignalTarget, write: () => T): T => {
    recordValuesBeforePlacement(target);

    return runWrite(CHILD_PLACEMENT, write);
};

const settleQueuedNotifies = (object: GObject.Object, property: string): void => {
    const name = canonicalName(property);

    for (const record of queuedNotifies.keys()) {
        if (record.object === object) {
            dropQueuedNotify(record, name);
        }
    }
};

const scheduleQueuedNotifies = (): void => {
    if (isFlushScheduled) {
        return;
    }

    if (queuedNotifies.size === 0 && queuedSignals.length === 0) {
        valuesBeforePlacement.clear();

        return;
    }

    isFlushScheduled = true;
    queueMicrotask(flushQueuedNotifies);
};

const handleNotify = (
    record: HandlerRecord,
    notify: NotifyBinding,
    args: unknown[],
    deliver: () => unknown,
): unknown => {
    const notified = notifiedProperty(notify, args);

    if (notified === null) {
        return undefined;
    }

    if (pendingWrites.includes(notified)) {
        dropQueuedNotify(record, notified);

        return undefined;
    }

    if (pendingWrites.includes(null)) {
        return undefined;
    }

    if (pendingWrites.includes(CHILD_PLACEMENT)) {
        queuePlacementNotify(record, notified, deliver);

        return undefined;
    }

    return deliver();
};

const holdNotify = (
    record: HandlerRecord,
    notify: NotifyBinding,
    args: unknown[],
    deliver: () => unknown,
): undefined => {
    const notified = notifiedProperty(notify, args);

    if (notified !== null && !pendingWrites.includes(notified) && !pendingWrites.includes(null)) {
        heldNotifies
            .getOrInsertComputed(record.owner, () => new Map())
            .getOrInsertComputed(record, () => new Map())
            .set(notified, deliver);
    }

    return undefined;
};

const releaseNotifies = (owner: SignalTarget): void => {
    for (const [record, byProperty] of heldNotifies.get(owner) ?? []) {
        for (const [property, deliver] of byProperty) {
            queuePlacementNotify(record, property, deliver);
        }
    }

    heldNotifies.delete(owner);
};

const queueAfterCommit = (
    record: HandlerRecord,
    notify: NotifyBinding | null,
    args: unknown[],
    deliver: () => unknown,
): undefined => {
    if (notify === null) {
        queuedSignals.push({ record, deliver });

        return undefined;
    }

    const notified = notifiedProperty(notify, args);

    if (notified !== null) {
        queuePlacementNotify(record, notified, deliver);
    }

    return undefined;
};

const isAwaitingCommit = (owner: SignalTarget): boolean =>
    isUncommitted(owner) && (!isRendering() || !isFromCurrentRender(owner));

const receiveSignal = (
    record: HandlerRecord,
    notify: NotifyBinding | null,
    args: unknown[],
    deliver: () => unknown,
): unknown => {
    if (isUncommitted(record.owner) && notify !== null) {
        return holdNotify(record, notify, args, deliver);
    }

    if (isAwaitingCommit(record.owner)) {
        return undefined;
    }

    if (record.isBlockable && isApplyingWrite()) {
        return notify === null ? undefined : handleNotify(record, notify, args, deliver);
    }

    if (insertedHandlers.has(record) && !signalReturnsValue(record.object, record.signal)) {
        return queueAfterCommit(record, notify, args, deliver);
    }

    return deliver();
};

const wrapHandler =
    (reference: WeakRef<HandlerRecord>, dispatch: Dispatch, notify: NotifyBinding | null): SignalHandler =>
    (...args: unknown[]): unknown => {
        const record = reference.deref();

        if (record === undefined || silencedHandlers.has(record)) {
            return undefined;
        }

        return receiveSignal(record, notify, args, () => dispatch(() => invokeHandler(record, notify, args)));
    };

const didReplaceHandler = (target: SignalTarget, prop: string, signal: string, handler: SignalHandler): boolean => {
    const existing = target.handlers.get(prop);

    if (existing?.signal !== signal || existing.object !== target.object) {
        return false;
    }

    existing.handler = handler;

    return true;
};

const addHandler = (
    target: SignalTarget,
    prop: string,
    { signal, handler, isBlockable, isAfter = false }: NewHandler,
): void => {
    const existing = target.handlers.get(prop);

    if (existing !== undefined) {
        offSignal(existing.object, existing.signal, existing.wrapped);
        queuedNotifies.delete(existing);
    }

    const record: HandlerRecord = {
        signal,
        handler,
        wrapped: (): undefined => undefined,
        isBlockable,
        object: target.object,
        owner: target,
    };

    record.wrapped = wrapHandler(new WeakRef(record), target.dispatch, notifyBindingFor(signal));
    onSignal(target.object, signal, record.wrapped, isAfter);
    target.handlers.set(prop, record);
};

const connectHandler = (target: SignalTarget, prop: string, signal: string, handler: SignalHandler): void => {
    if (!didReplaceHandler(target, prop, signal, handler)) {
        const isBlockable = isBlockableSignal(typeInfoFor(target.typeName), signal);
        addHandler(target, prop, { signal, handler, isBlockable });
    }
};

const connectInternalHandler = (target: SignalTarget, key: string, signal: string, handler: SignalHandler): void => {
    if (!didReplaceHandler(target, key, signal, handler)) {
        addHandler(target, key, { signal, handler, isBlockable: false });
    }
};

const connectInternalHandlerAfter = (
    target: SignalTarget,
    key: string,
    signal: string,
    handler: SignalHandler,
): void => {
    if (!didReplaceHandler(target, key, signal, handler)) {
        addHandler(target, key, { signal, handler, isBlockable: false, isAfter: true });
    }
};

const moveSignalTarget = (target: SignalTarget, object: GObject.Object): void => {
    target.object = object;

    for (const [prop, { signal, handler, isBlockable, object: connected }] of target.handlers) {
        if (connected !== object) {
            addHandler(target, prop, { signal, handler, isBlockable });
        }
    }
};

const disconnectHandler = (target: SignalTarget, prop: string): void => {
    const record = target.handlers.get(prop);

    if (record === undefined) {
        return;
    }

    offSignal(record.object, record.signal, record.wrapped);
    queuedNotifies.delete(record);
    target.handlers.delete(prop);
};

const disconnectHandlersExcept = (target: SignalTarget, kept: ReadonlySet<string>): void => {
    for (const [prop, { signal }] of target.handlers) {
        if (!kept.has(getSignalBaseName(signal))) {
            disconnectHandler(target, prop);
        }
    }
};

const pendingEndSignals = (object: GObject.Object): EndSignals | null => {
    if (object instanceof Gio.Application && object.getIsRegistered() && !object.getIsRemote()) {
        return SHUTDOWN_SIGNALS;
    }

    if (object instanceof Gtk.IMContext && object.getPreeditString()[0] !== "") {
        return PREEDIT_END_SIGNALS;
    }

    return object instanceof Gtk.DragSource && object.getDrag() !== null ? DRAG_END_SIGNALS : null;
};

const retainUntil = (record: HandlerRecord, last: string): void => {
    const release = (): undefined => {
        offSignal(record.object, record.signal, record.wrapped);
        offSignal(record.object, last, release);
        retainedHandlers.delete(record);

        return undefined;
    };

    retainedHandlers.add(record);
    onSignal(record.object, last, release);
};

const disconnectAllHandlers = (target: SignalTarget, ending: EndSignals | null = null): void => {
    for (const record of target.handlers.values()) {
        queuedNotifies.delete(record);

        if (ending?.names.has(getSignalBaseName(record.signal)) === true) {
            retainUntil(record, ending.last);
        } else {
            offSignal(record.object, record.signal, record.wrapped);
        }
    }

    target.handlers.clear();
};

export {
    applyMutation,
    applyPlacement,
    applyWrite,
    connectHandler,
    connectInternalHandler,
    connectInternalHandlerAfter,
    disconnectHandler,
    disconnectHandlersExcept,
    moveSignalTarget,
    pendingEndSignals,
    disconnectAllHandlers,
    flushQueuedNotifies,
    isApplyingWrite,
    isRendering,
    releaseNotifies,
    scheduleQueuedNotifies,
    whileInserting,
    whileRendering,
    whileSilenced,
    settleQueuedNotifies,
};
