import type {
    NavigationContainerProps as CoreContainerProps,
    NavigationContainerRef as CoreContainerRef,
    NavigationState as CoreNavigationState,
    ParamListBase,
    PartialState,
    Route,
} from "@react-navigation/core";
import type { ReactNode, Ref, RefObject } from "react";
import {
    BaseNavigationContainer,
    createNavigationContainerRef as createCoreContainerRef,
    useNavigationContainerRef as useCoreContainerRef,
} from "@react-navigation/core";
import { useEffect } from "react";
import type { TabViewNavigationState } from "./tab-view/types.js";
import { clearRoot, publishRoot } from "./shared/root-store.js";
import { useAdwaitaTheme } from "./theme.js";

/** State of a navigator in the tree of a {@link NavigationContainer}. Only a tab view navigator sets `pinnedKeys` and `parents`. */
type NavigationState<ParamList extends ParamListBase = ParamListBase> = Omit<CoreNavigationState<ParamList>, "routes"> &
    Readonly<
        Partial<Pick<TabViewNavigationState<ParamList>, "pinnedKeys" | "parents">> & {
            /** List of rendered routes. */
            routes: (Route<Extract<keyof ParamList, string>, ParamList[keyof ParamList]> & {
                state?: NavigationState | PartialState<NavigationState>;
            })[];
        }
    >;

/**
 * State a {@link NavigationContainer} starts from. Give a route a `key` to name it in the `pinnedKeys` and `parents` of
 * a tab view navigator.
 */
type InitialState = Readonly<
    Partial<Omit<NavigationState, "stale" | "routes">> & {
        /** Routes to render, each with the state of the navigator inside it. */
        routes: (Omit<Route<string>, "key"> & { key?: string; state?: InitialState })[];
    }
>;

/** Imperative navigation API of a {@link NavigationContainer}. */
type NavigationContainerRef<ParamList extends object> = {
    /** Replaces the state of the root navigator. */
    resetRoot(state: InitialState): void;
    /**
     * Returns the state of the navigation tree, or `undefined` before a navigator renders. It has no nested state for a
     * screen whose navigator is not mounted, such as a tab not opened yet; the state from `getState()` keeps it.
     */
    getRootState(): NavigationState | undefined;
} & CoreContainerRef<ParamList>;

/** The ref {@link createNavigationContainerRef} and {@link useNavigationContainerRef} return. */
type NavigationContainerRefWithCurrent<ParamList extends object> = NavigationContainerRef<ParamList> & {
    /** The API of the container that holds the ref, or `null` while none does. */
    current: NavigationContainerRef<ParamList> | null;
};

/** Props of {@link NavigationContainer}. */
type NavigationContainerProps<ParamList extends object = ReactNavigation.RootParamList> = Omit<
    CoreContainerProps,
    "initialState" | "navigationInChildEnabled" | "onStateChange" | "theme"
> & {
    /** Initial state of the navigation tree. */
    initialState?: InitialState;
    /**
     * Called with the latest navigation state when it changes. The state has no nested state for a screen whose
     * navigator is not mounted, such as a tab not opened yet, so save the ref's `getState()` to restore it later.
     */
    onStateChange?: (state: NavigationState | undefined) => void;
    /**
     * Theme handed to `useTheme` and option callbacks; defaults to the live Adwaita style state. It does not change
     * the native color scheme.
     */
    theme?: ReactNavigation.Theme;
    /** Receives the container's imperative navigation API. */
    ref?: Ref<NavigationContainerRef<ParamList>>;
};

/** The {@link NavigationContainer} component, generic over the root param list. */
type NavigationContainerComponent = <ParamList extends object = ReactNavigation.RootParamList>(
    props: NavigationContainerProps<ParamList>,
) => ReactNode;

/** Creates a ref to pass to {@link NavigationContainer}, for navigating from outside React. */
const createNavigationContainerRef: <
    ParamList extends object = ReactNavigation.RootParamList,
>() => NavigationContainerRefWithCurrent<ParamList> = createCoreContainerRef;

/** Returns a ref to pass to {@link NavigationContainer}, which stays the same while the component is mounted. */
const useNavigationContainerRef: <
    ParamList extends object = ReactNavigation.RootParamList,
>() => NavigationContainerRefWithCurrent<ParamList> = useCoreContainerRef;

/** Hosts the navigation tree: render it once at the root, around the navigators. */
const NavigationContainer: NavigationContainerComponent = NavigationContainerInner as NavigationContainerComponent;

const publishReadyRoot = (containerRef: RefObject<NavigationContainerRef<ParamListBase> | null>): void => {
    const container = containerRef.current;

    if (container?.isReady() === true) {
        publishRoot(containerRef, { state: container.getRootState(), options: container.getCurrentOptions() });
    }
};

function NavigationContainerInner({
    ref,
    theme,
    onReady,
    onStateChange,
    ...rest
}: NavigationContainerProps<ParamListBase>): ReactNode {
    const adwaitaTheme = useAdwaitaTheme();
    const containerRef = typeof ref === "object" ? ref : null;

    useEffect(() => {
        if (containerRef === null) {
            return undefined;
        }

        publishReadyRoot(containerRef);

        const unsubscribe = containerRef.current?.addListener("options", ({ data }) => {
            publishRoot(containerRef, { options: data.options });
        });

        return () => {
            unsubscribe?.();
            clearRoot(containerRef);
        };
    }, [containerRef]);

    return (
        <BaseNavigationContainer
            {...rest}
            ref={ref}
            theme={theme ?? adwaitaTheme}
            onReady={() => {
                if (containerRef !== null) {
                    publishReadyRoot(containerRef);
                }

                onReady?.();
            }}
            onStateChange={(state) => {
                if (containerRef !== null) {
                    publishRoot(containerRef, { state });
                }

                onStateChange?.(state);
            }}
        />
    );
}

export {
    createNavigationContainerRef,
    type InitialState,
    NavigationContainer,
    type NavigationContainerComponent,
    type NavigationContainerProps,
    type NavigationContainerRef,
    type NavigationContainerRefWithCurrent,
    type NavigationState,
    useNavigationContainerRef,
};
