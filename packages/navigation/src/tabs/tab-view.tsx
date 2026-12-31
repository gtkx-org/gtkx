import type { ParamListBase, TabNavigationState } from "@react-navigation/core";
import type { ReactElement, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import { AdwToolbarView, AdwViewStack, AdwViewSwitcher, AdwViewSwitcherBar, AdwWindowTitle } from "@gtkx/jsx/adw";
import { CommonActions, NavigationProvider } from "@react-navigation/core";
import { useCallback, useState } from "react";
import type { TabDescriptor, TabDescriptorMap, TabNavigationConfig, TabNavigationHelpers } from "./types.js";
import { HeaderBar } from "../shared/header-bar.js";
import { getFocusedRoute, requireDescriptor } from "../shared/routes.js";
import { ScenePage } from "../shared/scene-page.js";
import { usePopToTopOnBlur } from "../shared/use-pop-to-top-on-blur.js";

type TabViewProps = TabNavigationConfig & {
    state: TabNavigationState<ParamListBase>;
    navigation: TabNavigationHelpers;
    descriptors: TabDescriptorMap;
};

type TabHeaderProps = {
    descriptor: TabDescriptor;
    viewSwitcher: ReactElement | undefined;
};

type TabPageProps = {
    descriptor: TabDescriptor;
    isFocused: boolean;
    isLoaded: boolean;
};

const useTabSelection = (navigation: TabNavigationHelpers): ((name: string | null) => void) =>
    useCallback(
        (name: string | null) => {
            const current = navigation.getState();
            const focusedKey = getFocusedRoute(current).key;
            const route = current.routes.find((candidate) => candidate.key === name);

            if (route === undefined || route.key === focusedKey) {
                return;
            }

            const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });

            if (!event.defaultPrevented) {
                navigation.dispatch({ ...CommonActions.navigate(route.name, route.params), target: current.key });
            }
        },
        [navigation],
    );

const defaultViewSwitcher = (stack: Adw.ViewStack, isTop: boolean): ReactElement =>
    isTop ? (
        <AdwViewSwitcher stack={stack} policy={Adw.ViewSwitcherPolicy.WIDE} />
    ) : (
        <AdwViewSwitcherBar stack={stack} reveal />
    );

const defaultTabHeader = ({ descriptor, viewSwitcher }: TabHeaderProps): ReactElement => (
    <HeaderBar
        options={descriptor.options}
        titleWidget={viewSwitcher ?? <AdwWindowTitle title={descriptor.options.title ?? descriptor.route.name} />}
    />
);

const TabHeader = (props: TabHeaderProps): ReactNode => {
    const { descriptor, viewSwitcher } = props;
    const { route, options, navigation } = descriptor;

    if (options.headerShown === false) {
        return <>{viewSwitcher}</>;
    }

    return (
        <NavigationProvider route={route} navigation={navigation}>
            {options.header === undefined
                ? defaultTabHeader(props)
                : options.header({ route, navigation, options, viewSwitcher })}
        </NavigationProvider>
    );
};

const TabPage = ({ descriptor, isFocused, isLoaded }: TabPageProps): ReactNode => {
    const { route, options } = descriptor;

    return (
        <ScenePage
            name={route.key}
            title={options.tabBarLabel ?? options.title ?? route.name}
            useUnderline={options.useUnderline}
            iconName={options.tabBarIcon}
            badgeNumber={options.tabBarBadge}
            needsAttention={options.needsAttention}
            isFocused={isFocused}
            isLoaded={isLoaded || options.lazy === false}
            render={() => descriptor.render()}
        />
    );
};

const TabView = (props: TabViewProps): ReactNode => {
    const { state, navigation, descriptors, tabBarPosition = "top", tabBar } = props;
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);
    const focused = getFocusedRoute(state);
    const descriptor = requireDescriptor(descriptors, focused.key);
    const onVisibleChildChanged = useTabSelection(navigation);
    const isTop = tabBarPosition === "top";
    const defaultSwitcher = stack === null ? undefined : defaultViewSwitcher(stack, isTop);
    const viewSwitcher = tabBar === undefined ? defaultSwitcher : <>{tabBar({ state, navigation, descriptors })}</>;
    usePopToTopOnBlur(state, descriptors, navigation);

    return (
        <AdwToolbarView
            extendContentToTopEdge={props.extendContentToTopEdge}
            extendContentToBottomEdge={props.extendContentToBottomEdge}
            revealTopBars={props.revealTopBars}
            revealBottomBars={props.revealBottomBars}
            top={<TabHeader descriptor={descriptor} viewSwitcher={isTop ? viewSwitcher : undefined} />}
            bottom={isTop ? undefined : viewSwitcher}
        >
            <AdwViewStack
                ref={setStack}
                visibleChildName={focused.key}
                enableTransitions={descriptor.options.animation === "fade"}
                onNotifyVisibleChildName={onVisibleChildChanged}
            >
                {state.routes.map((route) => (
                    <TabPage
                        key={route.key}
                        descriptor={requireDescriptor(descriptors, route.key)}
                        isFocused={route.key === focused.key}
                        isLoaded={route.key === focused.key || state.preloadedRouteKeys.includes(route.key)}
                    />
                ))}
            </AdwViewStack>
        </AdwToolbarView>
    );
};

export { TabView };
