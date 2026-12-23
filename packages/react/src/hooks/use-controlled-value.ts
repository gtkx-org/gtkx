import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import { offSignal, onSignal } from "@gtkx/runtime";
import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import { reconciler } from "../reconciler/host-config.js";
import { applyWrite, isApplyingWrite, settleQueuedNotifies } from "../reconciler/signals.js";
import { describeElement, getTypeName, warnDismissal } from "../utils/dismissal.js";
import { useLatestRef } from "./use-latest-ref.js";

type ControlledValue<P extends GObject.Object, V> = {
    signal: string;
    read: (object: P) => unknown;
    write: (object: P, value: V) => void;
    canApply?: (object: P, value: V) => boolean;
    /** The element type of the children the value names; in development, a name that none of them has then warns. */
    namedChildType?: string;
    observe?: (object: P) => Gio.ListModel | null;
};

const warnUnknownName = (object: GObject.Object, prop: string, value: unknown, childType: string): void => {
    const name = String(value);

    warnDismissal(
        `${getTypeName(object)}:${prop}:${name}`,
        `${describeElement(object, {})} is given ${prop}="${name}", but has no <${childType} name="${name}">. ` +
            `GTKX applies ${prop} once one is added.`,
    );
};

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
        if (process.env.NODE_ENV !== "production" && operations.namedChildType !== undefined) {
            warnUnknownName(object, prop, value, operations.namedChildType);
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

/**
 * Keeps `prop` of the object at `value`, and returns a function that schedules another check. In development,
 * restoring a value the user dismissed warns with `dismissedThrough`, the app's prop that reports the change.
 */
const useControlledValue = <P extends GObject.Object, V>(
    objectRef: RefObject<P | null>,
    value: V | undefined,
    prop: string,
    operations: ControlledValue<P, V>,
    dismissedThrough: string | undefined,
): (() => void) => {
    const valueRef = useLatestRef(value);
    const scheduled = useRef(false);
    const observed = useRef<Gio.ListModel | null>(null);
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
            dismissedThrough !== undefined
        ) {
            warnRestored(object, prop, valueRef.current, dismissedThrough);
        }
    }, [objectRef, valueRef, prop, operations, dismissedThrough]);
    const schedule = useCallback(() => {
        if (scheduled.current) {
            return;
        }

        scheduled.current = true;
        queueMicrotask(() => {
            scheduled.current = false;
            reconciler.flushSyncWork();
            settle();
        });
    }, [settle]);
    const onChange = useCallback(() => {
        if (process.env.NODE_ENV !== "production" && !isApplyingWrite()) {
            isUserChange.current = true;
        }

        schedule();
    }, [schedule]);

    useLayoutEffect(settle);
    useLayoutEffect(() => {
        const instance = objectRef.current;

        if (instance === null || !isControlled) {
            return;
        }

        onSignal(instance, operations.signal, onChange);

        return () => {
            offSignal(instance, operations.signal, onChange);
        };
    }, [objectRef, isControlled, operations, onChange]);
    useLayoutEffect(() => {
        const instance = objectRef.current;
        const children = instance === null || !isControlled ? null : (operations.observe?.(instance) ?? null);

        if (children === observed.current) {
            return;
        }

        if (observed.current !== null) {
            offSignal(observed.current, "items-changed", schedule);
        }

        if (children !== null) {
            onSignal(children, "items-changed", schedule);
        }

        observed.current = children;
    });
    useLayoutEffect(
        () => () => {
            if (observed.current !== null) {
                offSignal(observed.current, "items-changed", schedule);
                observed.current = null;
            }
        },
        [schedule],
    );

    return schedule;
};

export { useControlledValue, type ControlledValue };
