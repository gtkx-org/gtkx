import type { ElementConfigOptions, ModuleExport } from "./config.ts";

const forTypes = (types: string[], config: ElementConfigOptions): Record<string, ElementConfigOptions> =>
    Object.fromEntries(types.map((type) => [type, config]));

const internal = (name: string): ModuleExport => ({ module: "@gtkx/react/internal", export: name });

const SINGLE_CHILD_TYPES: string[] = [
    "AdwBin",
    "AdwClamp",
    "AdwNavigationPage",
    "AdwSplitButton",
    "AdwStatusPage",
    "AdwTabOverview",
    "AdwToastOverlay",
    "AdwToggle",
    "GtkAspectFrame",
    "GtkButton",
    "GtkCheckButton",
    "GtkDragIcon",
    "GtkExpander",
    "GtkFlowBoxChild",
    "GtkFrame",
    "GtkGraphicsOffload",
    "GtkListBoxRow",
    "GtkListHeader",
    "GtkListItem",
    "GtkMenuButton",
    "GtkPopover",
    "GtkPopoverBin",
    "GtkRevealer",
    "GtkScrolledWindow",
    "GtkSearchBar",
    "GtkTreeExpander",
    "GtkViewport",
    "GtkWindowHandle",
];

const CONTENT_SETTER_TYPES: string[] = ["AdwBottomSheet", "AdwOverlaySplitView"];

const SINGLE_CHILD_CONFIG: ElementConfigOptions = { props: internal("ChildrenProps"), omittedProps: ["child"] };
const CONTENT_SETTER_CONFIG: ElementConfigOptions = { props: internal("ChildrenProps"), omittedProps: ["content"] };

/** `GMenuItem` props written as the GtkBuilder menu attribute of the same name, keyed by prop. */
const MENU_ITEM_ATTRIBUTES = {
    custom: "custom",
    hiddenWhen: "hidden-when",
    accel: "accel",
    icon: "icon",
    verbIcon: "verb-icon",
    useMarkup: "use-markup",
    submenuAction: "submenu-action",
    displayHint: "display-hint",
    textDirection: "text-direction",
} as const satisfies Record<string, string>;

/**
 * Inherited properties that a type's library documents as unsupported and aborts the process on, keyed by GLib type
 * name. Subtypes inherit an entry. Generated props leave these properties out, and elements refuse them.
 */
const UNSUPPORTED_PROPS: Record<string, string[]> = {
    AdwApplicationWindow: ["child", "titlebar"],
    AdwWindow: ["child", "titlebar"],
};

/**
 * Built-in GTK and Adwaita element metadata: base props, component wrappers, omitted properties,
 * and parent-created objects. Contains no behaviors and can be imported without loading GI bindings.
 */
const BUILTIN_ELEMENTS: Record<string, ElementConfigOptions> = {
    ...forTypes(SINGLE_CHILD_TYPES, SINGLE_CHILD_CONFIG),
    GtkSearchBar: {
        ...SINGLE_CHILD_CONFIG,
        props: internal("GtkSearchBarProps"),
        component: internal("createSearchBarComponent"),
    },
    GtkEventControllerKey: {
        acceptedChildTypes: ["GtkIMContext"],
        props: internal("GtkEventControllerKeyProps"),
    },
    GtkMediaFile: {
        component: internal("createMediaFileComponent"),
        props: {
            ...internal("GtkMediaFileElementProps"),
            composition: "factory",
            constructOnly: ["file", "inputStream"],
        },
    },
    GtkHeaderBar: {
        props: internal("GtkHeaderBarProps"),
    },
    GtkActionBar: {
        props: internal("GtkActionBarProps"),
    },
    GtkMenuButton: {
        props: internal("GtkMenuButtonProps"),
        component: internal("createCustomChildrenComponent"),
        omittedProps: ["child"],
    },
    GtkPopoverMenu: {
        props: internal("CustomChildrenProps"),
        component: internal("createCustomChildrenComponent"),
    },
    GtkPopoverMenuBar: {
        props: internal("CustomChildrenProps"),
        component: internal("createCustomChildrenComponent"),
    },
    GtkWindow: {
        props: internal("GtkWindowProps"),
        component: internal("createWindowComponent"),
        omittedProps: ["child"],
    },
    GtkApplicationWindow: {
        component: internal("createApplicationWindowComponent"),
    },
    GtkLabel: {
        props: internal("ChildrenProps"),
    },
    GtkTextBuffer: {
        props: internal("ChildrenProps"),
    },
    GtkTextTag: {
        props: internal("ChildrenProps"),
    },
    GtkTextChildAnchor: {
        props: { ...internal("GtkTextChildAnchorProps"), constructOnly: ["replacement"] },
    },
    GtkLayoutChild: {
        isLazy: true,
    },
    GtkStackPage: {
        isLazy: true,
    },
    GtkNotebookPage: {
        isLazy: true,
        props: internal("GtkNotebookPageProps"),
        omittedProps: ["tab"],
    },
    GActionGroup: {
        props: internal("ActionGroupProps"),
    },
    GtkAccessible: {
        props: { module: "@gtkx/react", export: "AccessibleProps" },
    },
    GtkWidget: {
        props: { ...internal("GtkWidgetProps"), constructOnly: ["textChildAnchor"] },
    },
    GtkBox: {
        props: internal("ChildrenProps"),
    },
    GtkListBox: {
        props: internal("GtkListBoxProps"),
        component: internal("createListBoxComponent"),
    },
    GtkFlowBox: {
        props: internal("ChildrenProps"),
    },
    GtkOverlay: {
        props: internal("GtkOverlayProps"),
        omittedProps: ["child"],
    },
    GtkShortcutController: {
        props: internal("GtkShortcutControllerProps"),
    },
    GtkCallbackAction: {
        component: internal("createCallbackActionComponent"),
        props: {
            ...internal("GtkCallbackActionElementProps"),
            composition: "factory",
            constructOnly: ["callback"],
        },
    },
    GtkCustomLayout: {
        component: internal("createCustomLayoutComponent"),
        props: {
            ...internal("GtkCustomLayoutElementProps"),
            composition: "factory",
            constructOnly: ["requestMode", "measure", "allocate"],
        },
    },
    GtkShortcutTrigger: {
        component: internal("createShortcutTriggerComponent"),
        props: {
            ...internal("GtkShortcutTriggerElementProps"),
            composition: "factory",
            constructOnly: ["accelerator"],
        },
    },
    GtkTextView: {
        acceptedChildTypes: ["GtkTextBuffer", "GtkWidget"],
        props: internal("ChildrenProps"),
    },
    GActionMap: {
        props: internal("ActionMapProps"),
    },
    GMenu: {
        acceptedChildTypes: ["GMenuItem"],
        props: internal("MenuProps"),
        component: internal("createMenuComponent"),
    },
    GMenuItem: {
        component: internal("createMenuItemComponent"),
        props: {
            ...internal("MenuItemProps"),
            constructOnly: ["label", "action", ...Object.keys(MENU_ITEM_ATTRIBUTES)],
        },
    },
    GtkColumnView: {
        acceptedChildTypes: ["GtkColumnViewColumn"],
        props: internal("ChildrenProps"),
    },
    GtkGrid: {
        props: internal("ChildrenProps"),
    },
    GtkFixed: {
        props: internal("ChildrenProps"),
    },
    GtkSizeGroup: {
        props: internal("GtkSizeGroupProps"),
        component: internal("createPortaledComponent"),
    },
    GtkConstraintLayout: {
        component: internal("createConstraintLayoutComponent"),
        props: internal("GtkConstraintLayoutProps"),
    },
    GtkStack: {
        props: internal("ChildrenProps"),
        component: internal("createStackComponent"),
    },
    GtkNotebook: {
        props: internal("GtkNotebookProps"),
    },
    GtkApplication: {
        acceptedChildTypes: ["GtkWindow"],
        props: { ...internal("GtkApplicationProps"), constructOnly: ["mainOptions"] },
        component: internal("createApplicationComponent"),
    },
    GtkAboutDialog: {
        props: { ...internal("GtkAboutDialogProps"), constructOnly: ["creditSections"] },
    },
    GtkScale: {
        props: internal("GtkScaleProps"),
    },
    GtkCalendar: {
        props: internal("GtkCalendarProps"),
    },
    GtkLevelBar: {
        props: internal("GtkLevelBarProps"),
    },
    GtkDropTarget: {
        props: internal("GtkDropTargetProps"),
    },
    GtkDrawingArea: {
        props: internal("GtkDrawingAreaProps"),
    },
    GtkCustomFilter: {
        props: internal("GtkCustomFilterProps"),
    },
    GtkCustomSorter: {
        props: internal("GtkCustomSorterProps"),
    },
    GtkMultiFilter: {
        acceptedChildTypes: ["GtkFilter"],
        props: internal("GtkMultiFilterProps"),
    },
    GtkMultiSorter: {
        acceptedChildTypes: ["GtkSorter"],
        props: internal("GtkMultiSorterProps"),
    },
    GListStore: {
        acceptedChildTypes: ["GObject"],
        props: internal("GListStoreProps"),
    },
    GtkDragSource: {
        props: internal("GtkDragSourceProps"),
    },
    AdwBottomSheet: {
        ...CONTENT_SETTER_CONFIG,
        component: internal("createBottomSheetComponent"),
    },
    AdwOverlaySplitView: {
        ...CONTENT_SETTER_CONFIG,
        component: internal("createOverlaySplitViewComponent"),
    },
    AdwClampScrollable: {
        props: internal("ChildrenProps"),
        omittedProps: ["child"],
    },
    AdwViewStackPage: {
        isLazy: true,
    },
    AdwTabPage: {
        isLazy: true,
        props: { ...internal("AdwTabPageProps"), constructOnly: ["parent"] },
    },
    AdwTabBar: {
        props: internal("AdwTabDropProps"),
    },
    AdwTabOverview: {
        props: internal("AdwTabDropProps"),
        component: internal("createTabOverviewComponent"),
        omittedProps: ["child"],
    },
    AdwAboutDialog: {
        props: {
            ...internal("AdwAboutDialogProps"),
            constructOnly: ["links", "creditSections", "acknowledgementSections", "legalSections", "otherApps"],
        },
    },
    AdwLayout: {
        isLazy: true,
    },
    AdwSidebar: {
        acceptedChildTypes: ["AdwSidebarSection"],
        props: internal("ChildrenProps"),
    },
    AdwSidebarSection: {
        acceptedChildTypes: ["AdwSidebarItem"],
        props: internal("ChildrenProps"),
    },
    AdwMultiLayoutView: {
        props: internal("AdwMultiLayoutViewProps"),
        component: internal("createMultiLayoutViewComponent"),
    },
    AdwDialog: {
        props: internal("AdwBreakpointsProps"),
        component: internal("createDialogComponent"),
        omittedProps: ["child"],
    },
    AdwApplicationWindow: {
        props: internal("AdwBreakpointsProps"),
        omittedProps: ["content"],
    },
    AdwWindow: {
        props: internal("AdwBreakpointsProps"),
        omittedProps: ["content"],
    },
    AdwBreakpointBin: {
        props: internal("AdwBreakpointsProps"),
        omittedProps: ["child"],
    },
    AdwActionRow: {
        props: internal("AdwPrefixSuffixRowProps"),
    },
    AdwEntryRow: {
        props: internal("AdwPrefixSuffixRowProps"),
    },
    AdwExpanderRow: {
        props: internal("AdwExpanderRowProps"),
    },
    AdwNavigationSplitView: {
        acceptedChildTypes: ["AdwNavigationPage"],
        props: internal("ChildrenProps"),
        component: internal("createNavigationSplitViewComponent"),
        omittedProps: ["content"],
    },
    AdwWrapBox: {
        props: internal("ChildrenProps"),
    },
    AdwCarousel: {
        props: internal("ChildrenProps"),
    },
    AdwPreferencesPage: {
        acceptedChildTypes: ["AdwPreferencesGroup"],
        props: internal("ChildrenProps"),
    },
    AdwPreferencesDialog: {
        acceptedChildTypes: ["AdwPreferencesPage"],
        props: internal("ChildrenProps"),
    },
    AdwPreferencesWindow: {
        acceptedChildTypes: ["AdwPreferencesPage"],
        props: internal("ChildrenProps"),
    },
    AdwPreferencesGroup: {
        props: internal("ChildrenProps"),
    },
    AdwTabView: {
        props: internal("ChildrenProps"),
    },
    AdwNavigationView: {
        acceptedChildTypes: ["AdwNavigationPage"],
        props: internal("ChildrenProps"),
    },
    AdwViewStack: {
        props: internal("ChildrenProps"),
        component: internal("createViewStackComponent"),
    },
    AdwToolbarView: {
        props: internal("AdwToolbarViewProps"),
        omittedProps: ["content"],
    },
    AdwHeaderBar: {
        props: internal("GtkHeaderBarProps"),
    },
    AdwShortcutsDialog: {
        acceptedChildTypes: ["AdwShortcutsSection"],
        props: internal("ChildrenProps"),
    },
    AdwShortcutsSection: {
        acceptedChildTypes: ["AdwShortcutsItem"],
        props: internal("ChildrenProps"),
    },
    AdwToggleGroup: {
        props: { ...internal("AdwToggleGroupProps"), composition: "intersection" },
        acceptedChildTypes: ["AdwToggle"],
        component: internal("createToggleGroupComponent"),
    },
    AdwAlertDialog: {
        props: internal("AdwAlertDialogProps"),
        omittedProps: ["extraChild"],
    },
};

export {
    SINGLE_CHILD_TYPES,
    CONTENT_SETTER_TYPES,
    MENU_ITEM_ATTRIBUTES,
    BUILTIN_ELEMENTS,
    UNSUPPORTED_PROPS,
};

export { CONTROLLED_PROPS, defaultPropName, type ControlledProp } from "./controlled-props.ts";

export type { ElementConfigOptions, ElementPropsExport, ModuleExport } from "./config.ts";
