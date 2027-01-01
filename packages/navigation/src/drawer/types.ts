import type {
    DefaultNavigatorOptions,
    Descriptor,
    DrawerActionHelpers,
    DrawerNavigationState,
    DrawerRouterOptions,
    NavigationHelpers,
    NavigationProp,
    ParamListBase,
    RouteProp,
} from "@react-navigation/core";
import type { ReactNode } from "react";
import type { HeaderOptions } from "../shared/types.js";

/** Events the drawer navigator emits on top of React Navigation's core events. */
type DrawerNavigationEventMap = {
    /** The user activated an item in the sidebar. */
    drawerItemPress: {
        /** No payload. */
        data: undefined;
        /** Calling `preventDefault` keeps the current screen. */
        canPreventDefault: true;
    };
};

/** Per-screen options of the drawer navigator. */
type DrawerNavigationOptions = HeaderOptions & {
    /** Renders a custom top bar instead of the default `AdwHeaderBar`, in the screen's navigation and route context. */
    header?: (props: DrawerHeaderProps) => ReactNode;
    /** Label shown in the sidebar; defaults to `title`, then to the route name. */
    drawerLabel?: string;
    /**
     * Name of the sidebar button in the default header while the screen has the focus: its tooltip and what a screen
     * reader says. A translated app should set it in `screenOptions`; defaults to `"Toggle Sidebar"`. Since 2.15.
     */
    drawerToggleLabel?: string;
    /**
     * Whether underscores in the sidebar label indicate mnemonics, so `drawerLabel: "_Settings"` selects the screen
     * with Alt+S while the sidebar is visible; defaults to `false`. Only {@link DrawerItemList} reads it.
     */
    useUnderline?: boolean;
    /** Icon name shown next to the sidebar label. */
    drawerIcon?: string;
    /** Whether the screen mounts on first focus instead of at startup; defaults to `true`. */
    lazy?: boolean;
    /** Whether a nested stack pops to its first screen when this screen loses focus; defaults to `false`. */
    popToTopOnBlur?: boolean;
};

/** Navigation object of a drawer screen. */
type DrawerNavigationProp<
    ParamList extends ParamListBase,
    RouteName extends keyof ParamList = keyof ParamList,
    NavigatorID extends string | undefined = undefined,
> = NavigationProp<
    ParamList,
    RouteName,
    NavigatorID,
    DrawerNavigationState<ParamList>,
    DrawerNavigationOptions,
    DrawerNavigationEventMap
> &
    DrawerActionHelpers<ParamList>;

/** Props a drawer screen component receives. */
type DrawerScreenProps<
    ParamList extends ParamListBase,
    RouteName extends keyof ParamList = keyof ParamList,
    NavigatorID extends string | undefined = undefined,
> = {
    /** Navigation object of the screen. */
    navigation: DrawerNavigationProp<ParamList, RouteName, NavigatorID>;
    /** The route the screen renders. */
    route: RouteProp<ParamList, RouteName>;
};

/** Arguments of a custom drawer `header` renderer. */
type DrawerHeaderProps = {
    /** The focused route. */
    route: RouteProp<ParamListBase>;
    /** Navigation object of the focused route. */
    navigation: DrawerNavigationProp<ParamListBase>;
    /** Resolved options of the focused route. */
    options: DrawerNavigationOptions;
};

/** Navigation helpers of the drawer navigator itself. */
type DrawerNavigationHelpers = NavigationHelpers<ParamListBase, DrawerNavigationEventMap> &
    DrawerActionHelpers<ParamListBase>;

/** Descriptor of one drawer route. */
type DrawerDescriptor = Descriptor<
    DrawerNavigationOptions,
    DrawerNavigationProp<ParamListBase>,
    RouteProp<ParamListBase>
>;

/** Descriptors of the drawer routes, keyed by route key. */
type DrawerDescriptorMap = Record<string, DrawerDescriptor>;

/** Arguments of a custom `drawerContent` renderer and props of {@link DrawerItemList}. */
type DrawerContentProps = {
    /** State of the drawer navigator. */
    state: DrawerNavigationState<ParamListBase>;
    /** Navigation helpers of the drawer navigator. */
    navigation: DrawerNavigationHelpers;
    /** Descriptors of the drawer routes. */
    descriptors: DrawerDescriptorMap;
};

/** Props of the drawer navigator beyond the options every navigator shares. */
type DrawerNavigationConfig = {
    /**
     * Renders the sidebar; defaults to a header bar above a {@link DrawerItemList}.
     *
     * Since 2.17, a navigator with its own `drawerContent` announces the title of a screen that opens while the focus
     * is in the content. With the default sidebar it announces nothing, because a screen reader reads the selected row.
     *
     * @example
     * ```tsx
     * const Sidebar = (props: DrawerContentProps) => (
     *     <AdwToolbarView
     *         top={<AdwHeaderBar end={<GtkMenuButton iconName="open-menu-symbolic" menuModel={<MainMenu />} />} />}
     *     >
     *         <GtkScrolledWindow hscrollbarPolicy={Gtk.PolicyType.NEVER}>
     *             <DrawerItemList {...props} />
     *         </GtkScrolledWindow>
     *     </AdwToolbarView>
     * );
     *
     * <Drawer.Navigator drawerContent={(props) => <Sidebar {...props} />}>
     *     <Drawer.Screen name="Inbox" component={Inbox} />
     *     <Drawer.Screen name="Settings" component={Settings} />
     * </Drawer.Navigator>;
     * ```
     */
    drawerContent?: (props: DrawerContentProps) => ReactNode;
    /**
     * Whether the sidebar overlays the content instead of sitting beside it, starting closed and closing whenever the
     * focused screen changes; defaults to `false`.
     */
    collapsed?: boolean;
    /** Which side the sidebar sits on; defaults to `"start"`. */
    sidebarPosition?: "start" | "end";
    /** Whether collapsing and uncollapsing leave the sidebar's visibility alone; defaults to `false`. */
    pinSidebar?: boolean;
    /** Minimum sidebar width, in the unit libadwaita uses for the split view. */
    minSidebarWidth?: number;
    /** Maximum sidebar width, in the unit libadwaita uses for the split view. */
    maxSidebarWidth?: number;
    /** Preferred sidebar width as a fraction of the total width. */
    sidebarWidthFraction?: number;
};

/** Props of the drawer `Navigator` component. */
type DrawerNavigatorProps = DefaultNavigatorOptions<
    ParamListBase,
    string | undefined,
    DrawerNavigationState<ParamListBase>,
    DrawerNavigationOptions,
    DrawerNavigationEventMap,
    DrawerNavigationProp<ParamListBase>
> &
    DrawerRouterOptions &
    DrawerNavigationConfig;

export type {
    DrawerContentProps,
    DrawerDescriptor,
    DrawerDescriptorMap,
    DrawerHeaderProps,
    DrawerNavigationConfig,
    DrawerNavigationEventMap,
    DrawerNavigationHelpers,
    DrawerNavigationOptions,
    DrawerNavigationProp,
    DrawerNavigatorProps,
    DrawerScreenProps,
};
