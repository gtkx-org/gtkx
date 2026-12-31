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
    applied: object;
    markDrift: () => void;
};

type HeldIdsOptions = {
    value: readonly string[] | null | undefined;
    defaultValue: readonly string[] | undefined;
    onChange: ((ids: string[]) => void) | null | undefined;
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
    const shorter = Math.min(reported.length, requested.length);
    let start = 0;

    while (start < shorter && reported[start] === requested[start]) {
        start += 1;
    }

    let end = 0;

    while (end < shorter - start && reported.at(-1 - end) === requested.at(-1 - end)) {
        end += 1;
    }

    const actual = new Set(reported.slice(start, reported.length - end));
    const different = actual.symmetricDifference(new Set(requested.slice(start, requested.length - end)));

    for (let index = 0; different.size > 0 && index < start + end; index++) {
        different.delete(reported[index < start ? index : index - start - end + reported.length] as string);
    }

    return different.size === 0;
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
