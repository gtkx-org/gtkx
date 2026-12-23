import { useLatestRef } from "@gtkx/react/internal";
import { createLogger, type Logger } from "@gtkx/utils";
import { startTransition, useLayoutEffect, useMemo, useState } from "react";
import { future } from "virtual:gtkx-config";

type ControlledSyncOptions<T> = {
    value: T;
    source?: object | null | undefined;
    target?: object | null | undefined;
    apply: (value: T) => void;
};

type ControlledSync = {
    /** Another object each time the value is applied, for a sync that depends on the outcome to take as its source. */
    applied: object;
    markDrift: () => void;
};

type HeldIdsOptions = {
    value: readonly string[] | null | undefined;
    defaultValue: readonly string[] | undefined;
    onChange: ((ids: string[]) => void) | null | undefined;
    /** The names of the value, default and handler props, for the development warning. */
    names: [value: string, defaultValue: string, onChange: string];
};

type HeldIds = Pick<HeldIdsOptions, "value" | "onChange">;

const log: Logger = createLogger("components");
const warned: Set<string> = new Set();

function warnDiscardedChanges([value, defaultValue, onChange]: HeldIdsOptions["names"]): void {
    if (warned.has(value)) {
        return;
    }

    warned.add(value);
    log.warn(
        `A collection view was given ${onChange} without ${value}, so it keeps ${value} empty and undoes every change ` +
            `the user makes. Update ${value} from ${onChange}, pass ${defaultValue} for a starting value the user can ` +
            `change, or set future.v3ControlledRestore, under which leaving ${value} out leaves it to the user.`,
    );
}

/**
 * Returns the ids a collection view applies and the handler it reports changes to. A given `value` is controlled.
 * Leaving it out keeps the view at no ids, unless a `defaultValue` was given at mount or `future.v3ControlledRestore`
 * is set: the view then holds the ids it was last given or last reported, starting from `defaultValue`. Ids compare
 * as sets, since selection and expansion apply them by position and ignore their order.
 */
function useHeldIds(options: HeldIdsOptions): HeldIds {
    const { value, defaultValue, onChange } = options;
    const [held, setHeld] = useState(value ?? defaultValue);
    const [isDefaulted] = useState(defaultValue !== undefined);

    if (value != null && !hasSameIds(value, held ?? [])) {
        setHeld(value);
    }

    if (value !== undefined || !(isDefaulted || future.v3ControlledRestore)) {
        if (process.env.NODE_ENV !== "production" && value === undefined && onChange != null) {
            warnDiscardedChanges(options.names);
        }

        return { value, onChange };
    }

    return {
        value: held,
        onChange: (next) => {
            setHeld(next);
            onChange?.(next);
        },
    };
}

function hasSameIds(reported: readonly string[], requested: readonly string[]): boolean {
    const wanted = new Set(requested);
    const actual = new Set(reported);

    return actual.size === wanted.size && actual.isSubsetOf(wanted);
}

function useControlledSync<T>(options: ControlledSyncOptions<T>): ControlledSync {
    const { value, source, target } = options;
    const [drift, setDrift] = useState(0);

    const markDrift = (): void => {
        startTransition(() => {
            setDrift((count) => count + 1);
        });
    };

    const applyRef = useLatestRef(options.apply);
    const applied = useMemo(() => ({ value, source, target, drift }), [value, source, target, drift]);

    useLayoutEffect(() => {
        applyRef.current(applied.value);
    }, [applyRef, applied]);

    return { applied, markDrift };
}

export { hasSameIds, useControlledSync, useHeldIds };
