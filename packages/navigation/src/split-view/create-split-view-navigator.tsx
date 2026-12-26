import type * as Adw from "@gtkx/gi/adw";
import type {
    NavigatorTypeBagBase,
    ParamListBase,
    StackActionHelpers,
    StackNavigationState,
    StackRouterOptions,
    StaticConfig,
    StaticScreenFactory,
    TypedNavigator,
} from "@react-navigation/core";
import type { ReactNode } from "react";
import { useProperty } from "@gtkx/react";
import { createNavigatorFactory, createScreenFactory, useNavigationBuilder } from "@react-navigation/core";
import { useState } from "react";
import type {
    SplitViewNavigationEventMap,
    SplitViewNavigationOptions,
    SplitViewNavigationProp,
    SplitViewNavigatorProps,
} from "./types.js";
import { useCollapsibleRouter } from "../shared/use-collapsible-router.js";
import { createSplitViewRouter } from "./split-view-router.js";
import { SplitView } from "./split-view.js";

/** Type bag describing the split view navigator to React Navigation's typed APIs. */
type SplitViewTypeBag<
    ParamList extends ParamListBase = ParamListBase,
    NavigatorID extends string | undefined = string | undefined,
> = {
    /** Route names and their params. */
    ParamList: ParamList;
    /** Optional navigator id. */
    NavigatorID: NavigatorID;
    /** Shape of the navigator state. */
    State: StackNavigationState<ParamList>;
    /** Per-screen options. */
    ScreenOptions: SplitViewNavigationOptions;
    /** Events the navigator emits. */
    EventMap: SplitViewNavigationEventMap;
    /** Navigation object per route. */
    NavigationList: {
        [RouteName in keyof ParamList]: SplitViewNavigationProp<ParamList, RouteName, NavigatorID>;
    };
    /** The navigator component. */
    Navigator: typeof SplitViewNavigator;
};

/** Declares a typed screen of a split view navigator for the static configuration API. */
const createSplitViewScreen: StaticScreenFactory<SplitViewTypeBag> = createScreenFactory<SplitViewTypeBag>();

/** Renders the screens of a {@link createSplitViewNavigator} in an `AdwNavigationSplitView`. */
function SplitViewNavigator({
    collapsed,
    collapseCondition,
    contentPlaceholder,
    sidebarPosition,
    minSidebarWidth,
    maxSidebarWidth,
    sidebarWidthFraction,
    popOnEscape,
    ...options
}: SplitViewNavigatorProps): ReactNode {
    const [view, setView] = useState<Adw.NavigationSplitView | null>(null);
    const isCollapsed = useProperty(view, "collapsed") ?? (collapseCondition === undefined && collapsed === true);
    const createRouter = useCollapsibleRouter(createSplitViewRouter, isCollapsed);

    const { state, describe, descriptors, navigation, render } = useNavigationBuilder<
        StackNavigationState<ParamListBase>,
        StackRouterOptions,
        StackActionHelpers<ParamListBase>,
        SplitViewNavigationOptions,
        SplitViewNavigationEventMap
    >(createRouter, options);

    return render(
        <SplitView
            view={view}
            onView={setView}
            isCollapsed={isCollapsed}
            state={state}
            navigation={navigation}
            descriptors={descriptors}
            describe={describe}
            collapsed={collapsed}
            collapseCondition={collapseCondition}
            contentPlaceholder={contentPlaceholder}
            sidebarPosition={sidebarPosition}
            minSidebarWidth={minSidebarWidth}
            maxSidebarWidth={maxSidebarWidth}
            sidebarWidthFraction={sidebarWidthFraction}
            popOnEscape={popOnEscape}
        />,
    );
}

/**
 * Creates a master/detail navigator rendered with `AdwNavigationSplitView`: the first screen fills the sidebar
 * pane, the rest are a stack in the content pane, and a narrow window collapses the two into one.
 *
 * The open content route has the focus even while the sidebar shows beside it, so a `useFocusEffect` in the sidebar
 * screen ends when a content route opens. Refresh the sidebar from its data source or the navigation state instead.
 */
function createSplitViewNavigator<
    const ParamList extends ParamListBase,
    const NavigatorID extends string | undefined = string | undefined,
    const TypeBag extends NavigatorTypeBagBase = SplitViewTypeBag<ParamList, NavigatorID>,
>(): TypedNavigator<TypeBag, undefined>;
/**
 * Creates a master/detail navigator rendered with `AdwNavigationSplitView`: the first screen fills the sidebar
 * pane, the rest are a stack in the content pane, and a narrow window collapses the two into one.
 *
 * The open content route has the focus even while the sidebar shows beside it, so a `useFocusEffect` in the sidebar
 * screen ends when a content route opens. Refresh the sidebar from its data source or the navigation state instead.
 */
function createSplitViewNavigator<
    const ParamList extends ParamListBase,
    const NavigatorID extends string | undefined = string | undefined,
    const TypeBag extends NavigatorTypeBagBase = SplitViewTypeBag<ParamList, NavigatorID>,
    const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config: Config): TypedNavigator<TypeBag, Config>;
function createSplitViewNavigator<
    const TypeBag extends NavigatorTypeBagBase,
    const Config extends StaticConfig<TypeBag> | undefined,
>(config?: Config): TypedNavigator<TypeBag, Config> {
    return createNavigatorFactory(SplitViewNavigator)(config) as TypedNavigator<TypeBag, Config>;
}

export { createSplitViewNavigator, createSplitViewScreen, SplitViewNavigator, type SplitViewTypeBag };
