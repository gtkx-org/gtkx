import * as GObject from "@gtkx/gi/gobject";
import { getSignalBaseName, offSignal, onSignal, type SignalHandler } from "@gtkx/runtime";
import { getObjectProperty, signalReturnsValue } from "@gtkx/runtime/internal";
import { toCamelIdentifier } from "@gtkx/utils";
import { type Dispatch, type HandlerRecord, isFromCurrentRender, isUncommitted, type SignalTarget } from "./node.js";
import { isReadableProperty, type TypeInfo, typeInfoFor } from "./metadata.js";

type NotifyBinding = { property: string | null };

type PendingWrite = string | null | typeof CHILD_PLACEMENT;

/** The signals that end the work an object still does for an element React removed, the `last` of them after the rest. */
type EndSignals = { names: ReadonlySet<string>; last: string };

type QueuedSignal = { record: HandlerRecord; deliver: () => unknown };

const NOTIFY_SIGNAL = "notify";
const NOTIFY_DETAIL_PREFIX = "notify::";
const CHILD_PLACEMENT = Symbol("child placement");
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

/** Whether the renderer's part of React's render phase is running, as {@link whileRendering} runs it. */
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

/**
 * Runs `render`, the renderer's part of React's render phase, such as creating an instance or placing its first
 * children. The signals that work makes the objects of the render's new elements emit reach their handlers before React
 * commits them, as GTK setting up the items of a new list item factory does.
 */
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

/**
 * Runs `change`, which GTKX makes to elements React is removing before it unparents them, without calling the handlers
 * of `targets` for the signals it causes.
 */
const whileSilenced = (targets: readonly SignalTarget[], change: () => void): void => {
    whileMarked(silencedHandlers, targets, change);
};

/**
 * Runs `attach`, which places `targets`, the widgets React commits for the first time, in a parent that stays, or shows
 * their window. The signals that this makes them emit, such as `realize` and `map`, reach their handlers after the
 * commit and its layout effects, like the notifications that placing children causes, except those whose handlers
 * return a value to GTK, which run at once. The signals of other objects placed with them, such as a list item
 * factory's `setup`, run at once.
 */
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

/** Delivers the notifications and signals that commits queued for after their layout effects. */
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

/**
 * Attaches, detaches or reorders a child of `target`. Signals the change causes stay blocked, but property
 * notifications are queued and delivered after the commit, unless the commit writes the property itself or the
 * value of a property `target` notifies ends up unchanged.
 */
const applyPlacement = <T>(target: SignalTarget, write: () => T): T => {
    recordValuesBeforePlacement(target);

    return runWrite(CHILD_PLACEMENT, write);
};

/**
 * Drops the notifications of `property` that child placement queued for `object`, for a property the commit leaves at
 * the value its prop asks for.
 */
const settleQueuedNotifies = (object: GObject.Object, property: string): void => {
    const name = canonicalName(property);

    for (const record of queuedNotifies.keys()) {
        if (record.object === object) {
            dropQueuedNotify(record, name);
        }
    }
};

/**
 * Delivers, after the commit's layout effects, the notifications that its child attaches and detaches caused and
 * that no later write in the commit superseded, and the signals held by {@link whileInserting}.
 */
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

/**
 * Holds the notification of `record`, whose element React has not committed, until {@link releaseNotifies}, unless
 * the renderer is writing the notified property.
 */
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

/**
 * Queues the notifications held for `owner`, an element React now commits, to be delivered after the commit like
 * those that placing children causes.
 */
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

const wrapHandler =
    (reference: WeakRef<HandlerRecord>, dispatch: Dispatch, notify: NotifyBinding | null): SignalHandler =>
    (...args: unknown[]): unknown => {
        const record = reference.deref();

        if (record === undefined || silencedHandlers.has(record)) {
            return undefined;
        }

        const deliver = (): unknown => dispatch(() => invokeHandler(record, notify, args));

        if (isUncommitted(record.owner) && notify !== null) {
            return holdNotify(record, notify, args, deliver);
        }

        if (isUncommitted(record.owner) && (!isRendering() || !isFromCurrentRender(record.owner))) {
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

/**
 * Connects `handler` to `signal` under the key `prop`, reusing the native connection while the signal and object stay
 * the same. A blockable handler, the default for configured user-event signals, doesn't run while the renderer writes.
 * The handler of an element React has not committed is not called for property notifications, which are held and
 * delivered after the commit that inserts the element, like those that placing children causes, nor for other signals,
 * except those that the render creating the element makes its objects emit within {@link whileRendering}, so a render
 * React abandons reports nothing once it ends. The signals that a widget emits while the commit that first inserts it
 * places it or shows its window, such as `realize` and `map`, wait until that commit's layout effects have run, as
 * {@link whileInserting} says; those of other objects, and those whose handlers return a value, do not.
 * With `isAfter`, the handler runs after the signal's default handler and every handler connected without it.
 */
const connectHandler = (
    target: SignalTarget,
    prop: string,
    signal: string,
    handler: SignalHandler,
    isBlockable: boolean = isBlockableSignal(typeInfoFor(target.typeName), signal),
    isAfter = false,
): void => {
    const existing = target.handlers.get(prop);

    if (existing?.signal === signal && existing.object === target.object) {
        existing.handler = handler;

        return;
    }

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

/** Makes `object` the object of `target`, and moves the handlers of `target` to it. */
const moveSignalTarget = (target: SignalTarget, object: GObject.Object): void => {
    target.object = object;

    for (const [prop, { signal, handler, isBlockable }] of target.handlers) {
        connectHandler(target, prop, signal, handler, isBlockable);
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

/** Disconnects the handlers of `target`, except those of the signals in `kept`. */
const disconnectHandlersExcept = (target: SignalTarget, kept: ReadonlySet<string>): void => {
    for (const [prop, { signal }] of target.handlers) {
        if (!kept.has(getSignalBaseName(signal))) {
            disconnectHandler(target, prop);
        }
    }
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

/**
 * Disconnects every handler `target` holds. With `ending`, the handlers of the signals it names stay connected until
 * the object emits the last of them once, so an application unmounted by `quit()` still runs its `shutdown` handler
 * when GLib shuts it down, and a drag source removed during a drag its `drag-end` handler when the drag ends.
 */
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
    disconnectHandler,
    disconnectHandlersExcept,
    type EndSignals,
    moveSignalTarget,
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
