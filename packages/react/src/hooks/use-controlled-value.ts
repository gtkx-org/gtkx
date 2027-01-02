import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import { offSignal, onSignal } from "@gtkx/runtime";
import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import { reconciler } from "../reconciler/host-config.js";
import { childrenNamed, isBoundaryHidden } from "../reconciler/node.js";
import { applyWrite, isApplyingWrite, settleQueuedNotifies } from "../reconciler/signals.js";
import { describeElement, getTypeName, warnDismissal, warnUnappliedName } from "../utils/dismissal.js";
import { useLatestRef } from "./use-latest-ref.js";

type ControlledValue<P extends GObject.Object, V> = {
    signal: string;
    read: (object: P) => unknown;
    write: (object: P, value: V) => void;
    canApply?: (object: P, value: V) => boolean;
    namedChildType?: string;
    observe?: (object: P) => Gio.ListModel | null;
};

type RenderedValue<V> = { prop: string; value: V | undefined; handlerName: string | undefined };

const applyControlledValue = <P extends GObject.Object, V>(
    object: P | null,
    value: V | undefined,
    prop: string,
    operations: ControlledValue<P, V>,
): boolean => {
    if (object === null || value === undefined) {
        return false;
    }

    if (Object.is(operations.read(object), value)) {
        settleQueuedNotifies(object, prop);

        return false;
    }

    if (operations.canApply !== undefined && !operations.canApply(object, value)) {
        const named = childrenNamed(object, value);

        if (named.some(isBoundaryHidden)) {
            settleQueuedNotifies(object, prop);
        } else if (process.env.NODE_ENV !== "production" && operations.namedChildType !== undefined) {
            warnUnappliedName({ object, props: {} }, prop, value, {
                child: `<${operations.namedChildType}>`,
                isEmpty: named.length > 0,
            });
        }

        return false;
    }

    applyWrite(prop, () => {
        operations.write(object, value);
    });

    return true;
};

const warnRestored = (object: GObject.Object, prop: string, value: unknown, handler: string): void => {
    warnDismissal(
        `${getTypeName(object)}:${prop}:${handler}`,
        `The user changed ${prop} on ${describeElement(object, {})} to ${String(!value)}, but the app still ` +
            `renders ${prop}={${String(value)}}, so GTKX restored it. Update the value from ${handler}, or leave ` +
            `${prop} out to let the widget manage it.`,
    );
};

const useCurrentSignal = (find: () => GObject.Object | null, signal: string, handler: () => void): void => {
    const connected = useRef<GObject.Object | null>(null);

    useLayoutEffect(() => {
        const object = find();

        if (object === connected.current) {
            return;
        }

        if (connected.current !== null) {
            offSignal(connected.current, signal, handler);
        }

        if (object !== null) {
            onSignal(object, signal, handler);
        }

        connected.current = object;
    });

    useLayoutEffect(
        () => () => {
            if (connected.current !== null) {
                offSignal(connected.current, signal, handler);
                connected.current = null;
            }
        },
        [signal, handler],
    );
};

const useAfterRender = (run: () => void): (() => void) => {
    const isScheduled = useRef(false);

    return useCallback(() => {
        if (isScheduled.current) {
            return;
        }

        isScheduled.current = true;

        queueMicrotask(() => {
            isScheduled.current = false;
            reconciler.flushSyncWork();
            run();
        });
    }, [run]);
};

const useControlledValue = <P extends GObject.Object, V>(
    objectRef: RefObject<P | null>,
    { prop, value, handlerName }: RenderedValue<V>,
    operations: ControlledValue<P, V>,
): (() => void) => {
    const valueRef = useLatestRef(value);
    const isUserChange = useRef(false);
    const isControlled = value !== undefined;

    const settle = useCallback(() => {
        const object = objectRef.current;
        const isRestore = isUserChange.current;
        isUserChange.current = false;
        const isApplied = applyControlledValue(object, valueRef.current, prop, operations);

        if (
            process.env.NODE_ENV !== "production" &&
            isApplied &&
            isRestore &&
            object !== null &&
            handlerName !== undefined
        ) {
            warnRestored(object, prop, valueRef.current, handlerName);
        }
    }, [objectRef, valueRef, prop, operations, handlerName]);

    const schedule = useAfterRender(settle);

    const onChange = useCallback(() => {
        if (process.env.NODE_ENV !== "production" && !isApplyingWrite()) {
            isUserChange.current = true;
        }

        schedule();
    }, [schedule]);

    useLayoutEffect(settle);
    const controlled = () => (isControlled ? objectRef.current : null);
    useCurrentSignal(controlled, operations.signal, onChange);

    useCurrentSignal(
        () => {
            const instance = controlled();

            return instance === null ? null : (operations.observe?.(instance) ?? null);
        },
        "items-changed",
        schedule,
    );

    return schedule;
};

export { applyControlledValue, useControlledValue, type ControlledValue };
