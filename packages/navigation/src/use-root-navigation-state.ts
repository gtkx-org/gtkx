import type { ParamListBase } from "@react-navigation/core";
import { useCallback, useSyncExternalStore } from "react";
import type { NavigationContainerRefWithCurrent, NavigationState } from "./navigation-container.js";
import { readRootState, subscribeToRootState } from "./shared/root-state-store.js";

/**
 * Selects a value from the root navigation state of the {@link NavigationContainer} that `navigationRef` is
 * passed to. Use it in components outside the navigators, such as window actions, where `useNavigationState`
 * throws. The component re-renders when the container becomes ready, after every navigation, and when the
 * container is removed or replaced.
 *
 * @param navigationRef The ref from `createNavigationContainerRef` or `useNavigationContainerRef` that the
 * container receives as `ref`.
 * @param selector Derives the value from the root state.
 * @returns The selected value, or `undefined` while no ready container holds the ref.
 */
function useRootNavigationState<ParamList extends ParamListBase, T>(
    navigationRef: NavigationContainerRefWithCurrent<ParamList>,
    selector: (state: NavigationState<ParamList>) => T,
): T | undefined {
    const subscribe = useCallback(
        (onStoreChange: () => void): (() => void) => subscribeToRootState(navigationRef, onStoreChange),
        [navigationRef],
    );
    const getSnapshot = useCallback((): NavigationState | undefined => readRootState(navigationRef), [navigationRef]);
    const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    return state === undefined ? undefined : selector(state as NavigationState<ParamList>);
}

export { useRootNavigationState };
