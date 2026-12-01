import type { NavigationContainerRefWithCurrent, NavigationState } from "@react-navigation/core";
import { useCallback, useSyncExternalStore } from "react";

/**
 * Selects a value from the root navigation state of the container `navigationRef` is passed to. Use it in
 * components outside the navigators, such as window actions, where `useNavigationState` throws. The component
 * re-renders when the container becomes ready and after every navigation.
 *
 * @param navigationRef A ref from `createNavigationContainerRef` or `useNavigationContainerRef`.
 * @param selector Derives the value from the root state.
 * @returns The selected value, or `undefined` until the container is ready.
 */
function useRootNavigationState<ParamList extends object, T>(
    navigationRef: NavigationContainerRefWithCurrent<ParamList>,
    selector: (state: NavigationState) => T,
): T | undefined {
    const subscribe = useCallback(
        (onStoreChange: () => void): (() => void) => {
            navigationRef.addListener("ready", onStoreChange);
            navigationRef.addListener("state", onStoreChange);

            return () => {
                navigationRef.removeListener("ready", onStoreChange);
                navigationRef.removeListener("state", onStoreChange);
            };
        },
        [navigationRef],
    );
    const getSnapshot = useCallback(
        (): NavigationState | undefined => (navigationRef.isReady() ? navigationRef.getRootState() : undefined),
        [navigationRef],
    );
    const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    return state === undefined ? undefined : selector(state);
}

export { useRootNavigationState };
