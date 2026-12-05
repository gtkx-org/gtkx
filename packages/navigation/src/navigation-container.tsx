import type {
    NavigationContainerProps as CoreContainerProps,
    NavigationContainerRef,
    ParamListBase,
} from "@react-navigation/core";
import type { ReactNode, Ref } from "react";
import { BaseNavigationContainer } from "@react-navigation/core";
import { useEffect } from "react";
import { publishRootState } from "./shared/root-state-store.js";
import { useAdwaitaTheme } from "./theme.js";

/** Props of {@link NavigationContainer}. */
type NavigationContainerProps<ParamList extends object = ReactNavigation.RootParamList> = Omit<
    CoreContainerProps,
    "navigationInChildEnabled" | "theme"
> & {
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

/** Hosts the navigation tree: render it once at the root, around the navigators. */
const NavigationContainer: NavigationContainerComponent = NavigationContainerInner as NavigationContainerComponent;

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

        if (containerRef.current?.isReady() === true) {
            publishRootState(containerRef, containerRef.current.getRootState());
        }

        return () => {
            publishRootState(containerRef, undefined);
        };
    }, [containerRef]);

    return (
        <BaseNavigationContainer
            {...rest}
            ref={ref}
            theme={theme ?? adwaitaTheme}
            onReady={() => {
                if (containerRef !== null) {
                    publishRootState(containerRef, containerRef.current?.getRootState());
                }

                onReady?.();
            }}
            onStateChange={(state) => {
                if (containerRef !== null) {
                    publishRootState(containerRef, state);
                }

                onStateChange?.(state);
            }}
        />
    );
}

export { NavigationContainer, type NavigationContainerComponent, type NavigationContainerProps };
