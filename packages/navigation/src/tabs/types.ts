import type { FutureTypes } from "@gtkx/runtime";
import type {
    DefaultNavigatorOptions,
    Descriptor,
    NavigationHelpers,
    NavigationProp,
    ParamListBase,
    RouteProp,
    TabActionHelpers,
    TabNavigationState,
    TabRouterOptions,
} from "@react-navigation/core";
import type { ReactElement, ReactNode } from "react";
import type { HeaderOptions } from "../shared/types.js";

/** Events the tab navigator emits on top of React Navigation's core events. */
type TabNavigationEventMap = {
    /** The user selected a tab in the view switcher; a custom `tabBar` emits it for its own tabs. */
    tabPress: {
        /** No payload. */
        data: undefined;
        /** Calling `preventDefault` keeps the current tab. */
        canPreventDefault: true;
    };
};

/** Per-screen options of the tab navigator. */
type TabNavigationOptions = HeaderOptions & {
    /** Renders a custom top bar instead of the default `AdwHeaderBar`, in the screen's navigation and route context. */
    header?: (props: TabHeaderProps) => ReactNode;
    /** Label shown in the view switcher; defaults to `title`, then to the route name. */
    tabBarLabel?: string;
    /**
     * Whether underscores in the tab label indicate mnemonics, in either switcher position, so
     * `tabBarLabel: "_World"` selects the tab with Alt+W; defaults to `false`. Header titles stay plain text, so put
     * the mnemonic in `tabBarLabel` and keep `title` plain.
     */
    useUnderline?: boolean;
    /** Icon name shown in the view switcher. */
    tabBarIcon?: string;
    /** Badge number shown in the view switcher; `0` hides the badge. */
    tabBarBadge?: number;
    /** Whether the view switcher highlights the tab as needing attention. */
    needsAttention?: boolean;
    /** Whether the screen mounts on first focus instead of at startup; defaults to `true`. */
    lazy?: boolean;
    /** Whether a nested stack pops to its first screen when this tab loses focus; defaults to `false`. */
    popToTopOnBlur?: boolean;
    /** Whether switching to this tab crossfades; defaults to `"none"`. */
    animation?: "fade" | "none";
};

/** Props of the tab navigator beyond the options every navigator shares. */
type TabNavigationConfig = {
    /**
     * Where the view switcher or the custom `tabBar` sits: in the header bar or in a bar below the content; defaults to
     * `"top"`. A top switcher takes the header's title widget, and a `headerTitle` replaces it, so to supply
     * `headerTitle`, move the switcher to the bottom or place it through a custom `header`. Hiding the header leaves a
     * top switcher visible on its own.
     */
    tabBarPosition?: "top" | "bottom";
    /** Whether the page extends behind the header and the tabs at the top, which then lie over it; defaults to `false`. */
    extendContentToTopEdge?: boolean;
    /** Whether the page extends behind the tabs at the bottom, which then lie over it; defaults to `false`. */
    extendContentToBottomEdge?: boolean;
    /**
     * Whether the header and the tabs at the top are shown; defaults to `true`. They slide in and out when it changes,
     * which resizes the page unless `extendContentToTopEdge` is set.
     */
    revealTopBars?: boolean;
    /**
     * Whether the tabs at the bottom are shown; defaults to `true`. They slide in and out when it changes, which
     * resizes the page unless `extendContentToBottomEdge` is set.
     */
    revealBottomBars?: boolean;
    /**
     * Renders the tabs in place of the view switcher, in the same position. To act as the view switcher does, a pressed
     * tab must emit `tabPress` and navigate to its route unless a listener prevents it. Dragging either bar moves the
     * window, so a drag source on a tab must claim the press in its `onUpdate`, once the tab's `dragCheckThreshold`
     * says that the pointer has moved far enough to drag.
     *
     * @example
     * ```tsx
     * const ViewTabs = ({ state, descriptors, navigation }: TabBarProps) => (
     *     <GtkBox spacing={6} accessibleRole={Gtk.AccessibleRole.TAB_LIST}>
     *         {state.routes.map(({ key, name, params }, index) => (
     *             <GtkButton
     *                 key={key}
     *                 label={descriptors[key]?.options.tabBarLabel ?? name}
     *                 cssClasses={[index === state.index ? "raised" : "flat"]}
     *                 accessibleRole={Gtk.AccessibleRole.TAB}
     *                 accessibleSelected={index === state.index}
     *                 onClicked={() => {
     *                     const event = navigation.emit({ type: "tabPress", target: key, canPreventDefault: true });
     *
     *                     if (!event.defaultPrevented) {
     *                         navigation.navigate(name, params);
     *                     }
     *                 }}
     *             />
     *         ))}
     *     </GtkBox>
     * );
     *
     * <Tabs.Navigator tabBar={(props) => <ViewTabs {...props} />}>
     *     <Tabs.Screen name="Inbox" component={Inbox} />
     *     <Tabs.Screen name="Archive" component={Archive} options={{ tabBarLabel: "Archived" }} />
     * </Tabs.Navigator>;
     * ```
     */
    tabBar?: (props: TabBarProps) => ReactNode;
};

/** Navigation object of a tab screen. */
type TabNavigationProp<
    ParamList extends ParamListBase,
    RouteName extends keyof ParamList = keyof ParamList,
    NavigatorID extends string | undefined = undefined,
> = NavigationProp<
    ParamList,
    RouteName,
    NavigatorID,
    TabNavigationState<ParamList>,
    TabNavigationOptions,
    TabNavigationEventMap
> &
    TabActionHelpers<ParamList>;

/** Props a tab screen component receives. */
type TabScreenProps<
    ParamList extends ParamListBase,
    RouteName extends keyof ParamList = keyof ParamList,
    NavigatorID extends string | undefined = undefined,
> = {
    /** Navigation object of the screen. */
    navigation: TabNavigationProp<ParamList, RouteName, NavigatorID>;
    /** The route the screen renders. */
    route: RouteProp<ParamList, RouteName>;
};

/** Arguments of a custom tab `header` renderer. */
type TabHeaderProps = {
    /** The focused route. */
    route: RouteProp<ParamListBase>;
    /** Navigation object of the focused route. */
    navigation: TabNavigationProp<ParamListBase>;
    /** Resolved options of the focused route. */
    options: TabNavigationOptions;
    /**
     * The view switcher or the custom `tabBar` to place in the header when `tabBarPosition` is `"top"`; `undefined`
     * otherwise. Under `future.v3ExactNavigationTypes` it fits the `titleWidget` of an `AdwHeaderBar`.
     */
    viewSwitcher: "v3ExactNavigationTypes" extends keyof FutureTypes ? ReactElement | undefined : ReactNode;
};

/** Navigation helpers of the tab navigator itself. */
type TabNavigationHelpers = NavigationHelpers<ParamListBase, TabNavigationEventMap> & TabActionHelpers<ParamListBase>;
/** Descriptor of one tab route. */
type TabDescriptor = Descriptor<TabNavigationOptions, TabNavigationProp<ParamListBase>, RouteProp<ParamListBase>>;
/** Descriptors of the tab routes, keyed by route key. */
type TabDescriptorMap = Record<string, TabDescriptor>;

/** Arguments of a custom `tabBar` renderer. */
type TabBarProps = {
    /** State of the tab navigator, whose `routes` follow the order of its screens. */
    state: TabNavigationState<ParamListBase>;
    /** Navigation helpers of the tab navigator. */
    navigation: TabNavigationHelpers;
    /** Descriptors of the tab routes, with the resolved options of each screen. */
    descriptors: TabDescriptorMap;
};

/** Props of the tab `Navigator` component. */
type TabNavigatorProps = DefaultNavigatorOptions<
    ParamListBase,
    string | undefined,
    TabNavigationState<ParamListBase>,
    TabNavigationOptions,
    TabNavigationEventMap,
    TabNavigationProp<ParamListBase>
> &
    TabRouterOptions &
    TabNavigationConfig;

export type {
    TabBarProps,
    TabDescriptor,
    TabDescriptorMap,
    TabHeaderProps,
    TabNavigationConfig,
    TabNavigationEventMap,
    TabNavigationHelpers,
    TabNavigationOptions,
    TabNavigationProp,
    TabNavigatorProps,
    TabScreenProps,
};
