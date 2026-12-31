import type {
    NavigatorTypeBagBase,
    ParamListBase,
    StaticConfig,
    StaticScreenFactory,
    TypedNavigator,
} from "@react-navigation/core";
import type { ComponentType, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import { createNavigatorFactory, createScreenFactory, useNavigationBuilder } from "@react-navigation/core";
import { useState } from "react";
import type {
    TabViewActionHelpers,
    TabViewEmittedEventMap,
    TabViewNavigationEventMap,
    TabViewNavigationOptions,
    TabViewNavigationProp,
    TabViewNavigationState,
    TabViewNavigatorProps,
    TabViewRouterOptions,
} from "./types.js";
import { createPageStore, hasLeft, readExistingTabs } from "./page-registry.js";
import { TabViewHost } from "./tab-view-host.js";
import { createTabViewRouter } from "./tab-view-router.js";
import { useScreenOwner } from "./tab-view-screens.js";

/** Type bag describing the tab view navigator to React Navigation's typed APIs. */
type TabViewTypeBag<
    ParamList extends ParamListBase = ParamListBase,
    NavigatorID extends string | undefined = string | undefined,
> = {
    /** Route names and their params. */
    ParamList: ParamList;
    /** Optional navigator id. */
    NavigatorID: NavigatorID;
    /** The navigator state. */
    State: TabViewNavigationState<ParamList>;
    /** Per-screen options. */
    ScreenOptions: TabViewNavigationOptions;
    /** Events the navigator emits. */
    EventMap: TabViewNavigationEventMap;
    /** Navigation object per route. */
    NavigationList: {
        [RouteName in keyof ParamList]: TabViewNavigationProp<ParamList, RouteName, NavigatorID>;
    };
    /** The navigator component. */
    Navigator: ComponentType<TabViewNavigatorProps<ParamList>>;
};

/** Declares a typed screen of a tab view navigator for the static configuration API. */
const createTabViewScreen: StaticScreenFactory<TabViewTypeBag> = createScreenFactory<TabViewTypeBag>();

/** Renders each open route of a {@link createTabViewNavigator} as a page of an `Adw.TabView`. */
function TabViewNavigator({ view: providedView, ...props }: TabViewNavigatorProps): ReactNode {
    const [view] = useState(() => providedView ?? new Adw.TabView());
    const owner = useScreenOwner();
    const [store] = useState(() => createPageStore(view, owner));

    const [router] = useState(() =>
        createTabViewRouter({
            readExistingTabs: () => readExistingTabs(store),
            hasLeft: (key) => hasLeft(store, key),
            forgetTab: store.delete,
        }),
    );

    const { state, descriptors, navigation, render } = useNavigationBuilder<
        TabViewNavigationState<ParamListBase>,
        TabViewRouterOptions,
        TabViewActionHelpers<ParamListBase>,
        TabViewNavigationOptions,
        TabViewEmittedEventMap
    >(router, props);

    return render(
        <TabViewHost
            {...props}
            view={view}
            store={store}
            state={state}
            navigation={navigation}
            descriptors={descriptors}
            replaceLastTab={props.replaceLastTab === true}
        />,
    );
}

/** Creates a navigator whose routes are the pages of an `Adw.TabView`, with a tab bar and an optional overview. */
function createTabViewNavigator<
    const ParamList extends ParamListBase,
    const NavigatorID extends string | undefined = string | undefined,
    const TypeBag extends NavigatorTypeBagBase = TabViewTypeBag<ParamList, NavigatorID>,
>(): TypedNavigator<TypeBag, undefined>;
/** Creates a navigator whose routes are the pages of an `Adw.TabView`, with a tab bar and an optional overview. */
function createTabViewNavigator<
    const ParamList extends ParamListBase,
    const NavigatorID extends string | undefined = string | undefined,
    const TypeBag extends NavigatorTypeBagBase = TabViewTypeBag<ParamList, NavigatorID>,
    const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config: Config): TypedNavigator<TypeBag, Config>;
function createTabViewNavigator<
    const TypeBag extends NavigatorTypeBagBase,
    const Config extends StaticConfig<TypeBag> | undefined,
>(config?: Config): TypedNavigator<TypeBag, Config> {
    return createNavigatorFactory(TabViewNavigator)(config) as TypedNavigator<TypeBag, Config>;
}

export { createTabViewNavigator, createTabViewScreen, TabViewNavigator, type TabViewTypeBag };
