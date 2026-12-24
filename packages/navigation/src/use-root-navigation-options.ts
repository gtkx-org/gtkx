import type { ParamListBase } from "@react-navigation/core";
import { useCallback, useSyncExternalStore } from "react";
import type { NavigationContainerRefWithCurrent } from "./navigation-container.js";
import type { HeaderOptions } from "./shared/types.js";
import { readRoot, subscribeToRoot } from "./shared/root-store.js";

/**
 * Selects a value from the options of the screen that the {@link NavigationContainer} `navigationRef` is passed to
 * shows, such as the title for its window. In nested navigators that is the innermost focused screen. The component
 * re-renders when the selected value changes, whether by navigation or by the screen's `setOptions`.
 *
 * @param navigationRef The ref from `createNavigationContainerRef` or `useNavigationContainerRef` that the
 * container receives as `ref`.
 * @param selector Derives the value from the options. It returns a primitive, because a navigator builds the elements
 * in its options again each time it renders.
 * @returns The selected value, or `undefined` while no ready container holds the ref.
 */
function useRootNavigationOptions<
    ParamList extends ParamListBase,
    T extends string | number | boolean | null | undefined,
>(navigationRef: NavigationContainerRefWithCurrent<ParamList>, selector: (options: HeaderOptions) => T): T | undefined {
    const subscribe = useCallback(
        (onStoreChange: () => void): (() => void) => subscribeToRoot(navigationRef, onStoreChange),
        [navigationRef],
    );

    const getSnapshot = (): T | undefined => {
        const { options } = readRoot(navigationRef);

        return options === undefined ? undefined : selector(options);
    };

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export { useRootNavigationOptions };
