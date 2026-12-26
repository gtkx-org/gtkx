import { offSignal, onSignal, type SignalHandler } from "@gtkx/runtime";
import { useCallback, useRef, useSyncExternalStore } from "react";

type ObjectValueCache<T extends object, V> = {
    object: T | null;
    key: string;
    value: V;
    isStale: boolean;
};

/**
 * Returns what `read` reads off `object`, reading it again when the object emits `signal` or when `key` changes, which
 * identifies the value among those the signal reports.
 */
function useObjectValue<T extends object, V>(
    object: T | null | undefined,
    signal: string,
    read: (object: T | null) => V,
    isEqual: (previous: V, next: V) => boolean = Object.is,
    key: string = signal,
): V {
    const resolved = object ?? null;
    const cacheRef = useRef<ObjectValueCache<T, V> | null>(null);

    const subscribe = useCallback(
        (onStoreChange: () => void): (() => void) => {
            if (resolved === null) {
                return (): void => undefined;
            }

            const markStale = (): void => {
                if (cacheRef.current !== null) {
                    cacheRef.current.isStale = true;
                }
            };
            const handler: SignalHandler = () => {
                markStale();
                onStoreChange();
            };

            onSignal(resolved, signal, handler);
            markStale();

            return () => {
                offSignal(resolved, signal, handler);
            };
        },
        [resolved, signal],
    );

    const getSnapshot = (): V => {
        const cache = cacheRef.current;
        const isSameSource = cache !== null && cache.object === resolved && cache.key === key;

        if (isSameSource && !cache.isStale) {
            return cache.value;
        }

        const next = read(resolved);
        const value = isSameSource && isEqual(cache.value, next) ? cache.value : next;
        cacheRef.current = { object: resolved, key, value, isStale: false };

        return value;
    };

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export { useObjectValue };
