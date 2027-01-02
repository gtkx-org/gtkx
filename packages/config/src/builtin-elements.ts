import type { ElementConfigOptions, ModuleExport } from "./config.ts";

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
 * Widget-valued properties that show the widget they hold, keyed by the GLib type name declaring them: those GTK's and
 * libadwaita's GtkBuilder support set in place of a child type, and those the library documents as a widget it
 * displays. Subtypes inherit an entry. Child placement messages suggest these properties, and under
 * `future.v3ExactPropTypes` no other widget-valued property of the two libraries takes an element; a property that only
 * refers to a widget shown elsewhere, such as `focusWidget` or `stack`, is not one of them.
 */
const WIDGET_SHOWING_PROPS: Record<string, string[]> = {
    AdwAlertDialog: ["extraChild"],
    AdwApplicationWindow: ["content"],
    AdwBin: ["child"],
    AdwBottomSheet: ["bottomBar", "content", "sheet"],
    AdwBreakpointBin: ["child"],
    AdwClamp: ["child"],
    AdwClampScrollable: ["child"],
    AdwDialog: ["child"],
    AdwFlap: ["content", "flap", "separator"],
    AdwHeaderBar: ["titleWidget"],
    AdwMessageDialog: ["extraChild"],
    AdwNavigationPage: ["child"],
    AdwNavigationSplitView: ["content", "sidebar"],
    AdwOverlaySplitView: ["content", "sidebar"],
    AdwPreferencesGroup: ["headerSuffix"],
    AdwPreferencesPage: ["banner"],
    AdwSidebar: ["placeholder"],
    AdwSidebarItem: ["suffix"],
    AdwSplitButton: ["child", "popover"],
    AdwStatusPage: ["child"],
    AdwTabBar: ["endActionWidget", "startActionWidget"],
    AdwTabOverview: ["child"],
    AdwToast: ["customTitle"],
    AdwToastOverlay: ["child"],
    AdwToggle: ["child"],
    AdwToolbarView: ["content"],
    AdwViewSwitcherSidebar: ["placeholder"],
    AdwWindow: ["content"],
    GtkAspectFrame: ["child"],
    GtkButton: ["child"],
    GtkCenterBox: ["centerWidget", "endWidget", "startWidget"],
    GtkCheckButton: ["child"],
    GtkColumnViewCell: ["child"],
    GtkDragIcon: ["child"],
    GtkExpander: ["child", "labelWidget"],
    GtkFlowBoxChild: ["child"],
    GtkFrame: ["child", "labelWidget"],
    GtkGraphicsOffload: ["child"],
    GtkHeaderBar: ["titleWidget"],
    GtkListBoxRow: ["child"],
    GtkListHeader: ["child"],
    GtkListItem: ["child"],
    GtkMenuButton: ["child", "popover"],
    GtkOverlay: ["child"],
    GtkPaned: ["endChild", "startChild"],
    GtkPopover: ["child"],
    GtkPopoverBin: ["child", "popover"],
    GtkRevealer: ["child"],
    GtkScrolledWindow: ["child"],
    GtkSearchBar: ["child"],
    GtkTreeExpander: ["child"],
    GtkTreeViewColumn: ["widget"],
    GtkViewport: ["child"],
    GtkWindow: ["child", "titlebar"],
    GtkWindowHandle: ["child"],
};

/**
 * Props, own or inherited, that a type's library does not support and crashes the process or logs criticals on, keyed
 * by GLib type name: properties, and `children` for a widget that builds its own content. Subtypes inherit an entry.
 * Generated props leave these props out, and elements refuse them.
 */
const UNSUPPORTED_PROPS: Record<string, string[]> = {
    AdwApplicationWindow: ["child", "titlebar"],
    AdwMessageDialog: ["child"],
    AdwWindow: ["child", "titlebar"],
    /**
     * TODO: GTK 4.22 removes the child a combo box shows from a box that does not hold it and builds another cell view
     * in its place, logging criticals and leaving the first cell view beside the new child. Remove once a GTK release
     * replaces the child cleanly and GTKX requires it.
     * https://gitlab.gnome.org/GNOME/gtk/-/blob/4.22.5/gtk/gtkcombobox.c#L1150
     * https://github.com/gtkx-org/gtkx/issues/1977
     */
    GtkComboBox: ["child"],
    GtkEmojiChooser: ["child", "children"],
    GtkPopoverMenu: ["child", "children"],
    GtkShortcutsWindow: ["child", "titlebar"],
};

/**
 * Props that `UNSUPPORTED_PROPS` leaves out, keyed as it is. Generated props leave them out, and elements refuse them,
 * only under `future.v3ExactPropTypes`. Without it, elements take them with a warning in development.
 */
const FLAGGED_UNSUPPORTED_PROPS: Record<string, string[]> = {
    /**
     * TODO: GTK 4.22 measures a popover with a layout manager without its arrow and its shadow, so a small one asks for
     * a negative size, which ends the app, and a larger one shows neither. Remove once a GTK release makes room for them
     * and GTKX requires it.
     * https://github.com/gtkx-org/gtkx/issues/3246
     */
    GtkPopover: ["layoutManager"],
};

/**
 * Widgets that their library supports only as the child of a widget of certain types, keyed by GLib type name, with
 * those types. Subtypes inherit an entry, and a subtype of one of those types will do. The parent is the widget that
 * holds the widget once it is placed, which may be one inside the element's parent. Elements throw when that parent is
 * of none of the types. An empty list marks a widget that its library shows only when it presents it, as GTK does a
 * window and libadwaita a dialog, and that crashes the process or logs criticals in any parent: elements throw before
 * placing one in a slot that takes any widget, and its component presents it instead.
 */
const REQUIRED_PARENTS: Record<string, string[]> = {
    AdwDialog: [],
    GtkFlowBoxChild: ["GtkFlowBox"],
    GtkRoot: [],
};

/**
 * Widgets that their library supports only as the child of a widget of certain types but that render elsewhere, with
 * GTK criticals or without being shown, keyed by GLib type name, with those types. Subtypes inherit an entry, and a
 * subtype of one of those types will do. The parent is the widget that holds the widget once it is placed, such as the
 * list box an `AdwPreferencesGroup` holds. When that parent is of none of the types, elements throw under
 * `future.v3ChildPlacementErrors`, and render with a warning in development otherwise.
 */
const EXPECTED_PARENTS: Record<string, string[]> = {
    GtkListBoxRow: ["GtkListBox"],
    GtkSourceGutterRenderer: ["GtkSourceGutter"],
};

/**
 * Widgets that their library supports only inside a widget of certain types but that render elsewhere with GTK
 * criticals, keyed by GLib type name, with those types. Subtypes inherit an entry, and a subtype of one of those
 * types will do. Any widget above the widget will do, such as the button inside a `GtkMenuButton`. At the end of the
 * commit that places the widget, once the widgets above it exist, elements with none of the types above them throw
 * under `future.v3ChildPlacementErrors`, and render with a warning in development otherwise.
 */
const EXPECTED_ANCESTORS: Record<string, string[]> = {
    AdwButtonContent: ["GtkButton"],
};

/**
 * Props that keep their value when removed or set to `null`, keyed by GLib type name: their setter does not take the
 * default the property declares, so the library has no way back to it. Subtypes inherit an entry.
 */
const UNRESETTABLE_PROPS: Record<string, string[]> = {
    AdwAboutWindow: ["title"],
    AdwPreferencesWindow: ["title"],
    GApplication: ["actionGroup"],
    GtkCellRendererPixbuf: ["pixbufExpanderClosed", "pixbufExpanderOpen"],
    GtkCellRendererText: ["language"],
    GtkComboBox: ["entryTextColumn", "idColumn"],
    GtkFileChooserNative: ["filter"],
    GtkSourcePrintCompositor: ["bodyFontName", "footerFontName", "headerFontName", "lineNumbersFontName"],
    GtkStringFilter: ["expression"],
    GtkTextTag: ["tabs"],
    GtkWindow: ["startupId"],
    VteTerminal: ["contextMenu", "pty"],
    WebKitPrintOperation: ["pageSetup", "printSettings"],
};

/**
 * Props that a library takes only until it registers an application or realizes a widget, and refuses with a critical
 * afterwards, keyed by GLib type name. Elements then leave them unwritten, so the object keeps the value it has.
 * Subtypes inherit an entry.
 */
const SETUP_PROPS: Record<string, string[]> = {
    GApplication: ["actionGroup", "applicationId", "flags", "version"],
    GtkGLArea: ["allowedApis", "useEs"],
};

/**
 * Props that an element is not constructed with but given once React commits it, keyed by GLib type name: GTK lays out a
 * long paragraph in quadratic time when it realizes a text view that already holds it. Subtypes inherit an entry.
 */
const COMMITTED_PROPS: Record<string, string[]> = {
    GtkTextBuffer: ["text"],
};

/**
 * Props that an object fills itself while they are `null`, keyed by GLib type name: a text view makes its own buffer,
 * and cannot be constructed with a `null` one. Subtypes inherit an entry.
 */
const SELF_FILLED_PROPS: Record<string, string[]> = {
    GtkTextView: ["buffer"],
};

/**
 * Groups of props of which a widget shows one, keyed by GLib type name: writing one clears the others. Subtypes inherit
 * an entry.
 */
const EXCLUSIVE_PROPS: Record<string, string[][]> = {
    AdwSplitButton: [
        ["iconName", "label"],
        ["menuModel", "popover"],
    ],
    AdwStatusPage: [["iconName", "paintable"]],
    GtkButton: [["iconName", "label"]],
    GtkCellRendererText: [["size", "sizePoints"]],
    GtkEntry: [
        ["primaryIconGicon", "primaryIconName", "primaryIconPaintable"],
        ["secondaryIconGicon", "secondaryIconName", "secondaryIconPaintable"],
    ],
    GtkImage: [["file", "gicon", "iconName", "paintable", "resource"]],
    GtkMenuButton: [
        ["iconName", "label"],
        ["menuModel", "popover"],
    ],
    GtkPicture: [["file", "paintable"]],
    GtkPopoverBin: [["menuModel", "popover"]],
    GtkTextTag: [["size", "sizePoints"]],
    GtkWidget: [["tooltipMarkup", "tooltipText"]],
};

const FONT_PARTS: string[] = ["family", "size", "sizePoints", "stretch", "style", "variant", "weight"];

/** Props whose value sets those listed for them, keyed by GLib type name. Subtypes inherit an entry. */
const SHORTHAND_PROPS: Record<string, Record<string, string[]>> = {
    GtkCellRendererText: { font: FONT_PARTS, fontDesc: FONT_PARTS },
    GtkTextTag: { font: FONT_PARTS, fontDesc: FONT_PARTS },
};

/**
 * The `-set` property that writing a prop turns on, for the props whose own name does not give it, keyed by GLib type
 * name. Subtypes inherit an entry.
 */
const SET_PROPS: Record<string, Record<string, string>> = {
    GtkCellRendererText: { alignment: "alignSet", sizePoints: "sizeSet" },
    GtkTextTag: { sizePoints: "sizeSet" },
};

/**
 * Props that name an element among its siblings, keyed by GLib type name: the container they share refuses a name that
 * another of its children has. Subtypes inherit an entry.
 */
const SIBLING_NAME_PROPS: Record<string, string[]> = {
    AdwNavigationPage: ["tag"],
    AdwPreferencesPage: ["name"],
    AdwToggle: ["name"],
};

/**
 * Properties a type's object must be constructed with, keyed by GLib type name: without them, its library crashes the
 * process or logs a critical when the object is constructed, released or used. Subtypes inherit an entry.
 * A nested list gives alternatives, any one of which will do. Generated props require each property that has no
 * alternative, and generated constructors also require one of each set of alternatives. Constructors throw a `TypeError`
 * before constructing an object without a property, or with every one of its alternatives missing or `null`.
 */
const REQUIRED_CONSTRUCT_PROPS: Record<string, (string | string[])[]> = {
    AdwAnimation: ["target"],
    AdwLayoutSlot: ["id"],
    AdwPropertyAnimationTarget: ["object", "pspec"],
    AdwSpringAnimation: ["springParams"],
    AdwSwipeTracker: ["swipeable"],
    FlatpakRef: ["name", "arch", "branch"],
    GBinding: ["source", "sourceProperty", "target", "targetProperty"],
    GBytesIcon: ["bytes"],
    GConverterInputStream: ["converter"],
    GConverterOutputStream: ["converter"],
    GDBusObjectManagerClient: ["objectPath"],
    GDBusObjectManagerServer: ["objectPath"],
    GESClipAsset: ["extractableType"],
    GESEffectAsset: ["id"],
    GEmblem: ["icon"],
    GEmblemedIcon: ["gicon"],
    GFileIcon: ["file"],
    GFilterInputStream: ["baseStream"],
    GFilterOutputStream: ["baseStream"],
    GInetSocketAddress: ["address"],
    GPropertyAction: ["object", "propertyName"],
    GSimpleIOStream: ["inputStream", "outputStream"],
    GSocketConnection: ["socket"],
    GTcpWrapperConnection: ["baseIoStream"],
    GThemedIcon: [["name", "names"]],
    GUdevEnumerator: ["client"],
    GckSlot: ["module"],
    GeocodeNominatim: ["baseUrl", "maintainerEmailAddress"],
    GlyCreator: ["mimeType"],
    GskGLShader: [["source", "resource"]],
    GstVulkanDevice: ["physicalDevice"],
    GstVulkanOperation: ["commandPool"],
    GtkAlternativeTrigger: ["first", "second"],
    GtkNamedAction: ["actionName"],
    GtkPrintJob: ["pageSetup", "printer", "settings"],
    GtkSignalAction: ["signalName"],
    JSCClass: ["context"],
    JSCWeakValue: ["value"],
    MctManager: ["connection"],
    MctUserManager: ["connection"],
    NMSecretAgentOld: ["identifier"],
    OstreeSePolicy: [["path", "rootfsDfd"]],
    OstreeSysrootUpgrader: ["sysroot"],
    PanelSettings: ["schemaId", "schemaIdPrefix", "pathPrefix"],
    SpellingTextBufferAdapter: ["buffer"],
    WebKitFindController: ["webView"],
    WebKitUserContentFilterStore: ["path"],
    WpAsyncEventHook: ["getNextStep", "executeStep"],
    WpSimpleEventHook: ["closure"],
};

/**
 * Properties that `REQUIRED_CONSTRUCT_PROPS` leaves out, keyed as it is. Constructors throw a `TypeError` without them
 * too, and the types require them only under `future.v3RequiredConstructProps`.
 */
const FLAGGED_REQUIRED_CONSTRUCT_PROPS: Record<string, string[]> = {
    GtkSourceFileLoader: ["buffer", "file"],
    GtkSourceFileSaver: ["buffer", "file"],
    GtkSourceMark: ["category"],
    GtkSourceRegion: ["buffer"],
    GtkSourceSearchContext: ["buffer"],
};

/**
 * Types whose working instances only their library creates, keyed by GLib type name, with what to use instead. An
 * instance constructed from props lacks state that no property sets, so its library crashes or ignores it. The
 * generated JSX has no element for these types, and rendering one throws instead of constructing it; an entry does not
 * cover subtypes.
 */
const PROVIDED_OBJECTS: Record<string, string> = {
    GAppInfoMonitor:
        "GIO supports only the monitor Gio.AppInfoMonitor.get() returns. Connect to its changed signal with useSignal " +
        "instead.",
    GDBusActionGroup: "only Gio.DBusActionGroup.get() creates a working one.",
    GDBusMenuModel: "only Gio.DBusMenuModel.get() creates a working one.",
    GDBusMethodInvocation:
        "GDBus creates one for each incoming call and passes it to the methods you export with Gio.exportDBusObject().",
    GFileEnumerator: "only a Gio.File creates a working one, with enumerateChildren().",
    GFileIOStream:
        "only a Gio.File creates a working one, with openReadwrite(), createReadwrite() or replaceReadwrite().",
    GFileInputStream: "only a Gio.File creates a working one, with read().",
    GFileOutputStream: "only a Gio.File creates a working one, with create(), replace() or appendTo().",
    GInetAddress: "only Gio.InetAddress.newFromString(), newAny() and newLoopback() create a working one.",
    GdkDmabufTexture: "only Gdk.DmabufTextureBuilder creates a working one.",
    GdkGLTexture: "only Gdk.GLTextureBuilder creates a working one.",
    GdkMemoryTexture: "only Gdk.MemoryTexture.new() and Gdk.MemoryTextureBuilder create a working one.",
    GdkPixbufSimpleAnimIter: "only getIter() on a GdkPixbuf.PixbufSimpleAnim creates a working one.",
    GtkDragIcon:
        "GTK shows only the drag icon it creates for a drag. Give the drag an image with the icon prop of " +
        "<GtkDragSource>, or portal a widget into Gtk.DragIcon.getForDrag(drag) when the drag begins.",
    GtkSettings:
        "GTK reads only the settings object it creates for the display. Set the properties of " +
        "Gtk.Settings.getDefault() in an effect instead.",
    GtkStyleContext:
        "GTK creates the style context of each widget itself. Style a widget with its cssClasses or style prop instead.",
};

const PERMISSION_REQUEST =
    "a web view creates one when a page asks for the permission, and passes it to the view's onPermissionRequest handler.";

/**
 * Types that `PROVIDED_OBJECTS` leaves out, keyed and worded as it is. Their elements throw and leave the generated JSX
 * only under `future.v3ProvidedObjectErrors`. An element that can configure an object its parent creates stays in the
 * generated JSX, and throws only where it would construct one.
 */
const FLAGGED_PROVIDED_OBJECTS: Record<string, string> = {
    AdwEnumListItem: "only an Adw.EnumListModel creates one that has a name and a value.",
    AdwLeafletPage:
        "a leaflet creates the page of each of its children. Set the properties of the one its getPage() returns in an " +
        "effect instead.",
    AdwSqueezerPage:
        "a squeezer creates the page of each of its children. Set the properties of the one its getPage() returns in " +
        "an effect instead.",
    AdwViewStackPages: "only getPages() on an Adw.ViewStack creates a working one.",
    GVfs: "only Gio.Vfs.getDefault() and Gio.Vfs.getLocal() return a working one.",
    GVolumeMonitor:
        "GIO supports only the monitor Gio.VolumeMonitor.get() returns. Connect to its signals with useSignal instead.",
    GdkContentDeserializer:
        "GDK creates one for each value it reads and passes it to the function given to " +
        "Gdk.contentRegisterDeserializer().",
    GdkContentSerializer:
        "GDK creates one for each value it writes and passes it to the function given to " +
        "Gdk.contentRegisterSerializer().",
    GdkDeviceTool: "GDK creates one for each tool of a tablet. Read it with getDeviceTool() on a Gtk.GestureStylus.",
    GdkMonitor: "GDK creates one for each monitor. Take one from getMonitors() on the Gdk.Display instead.",
    GtkColumnViewCell: "a column view creates one for each cell and passes it to the factory of the cell's column.",
    GtkColumnViewRow: "a column view creates one for each row and passes it to its rowFactory.",
    GtkColumnViewSorter:
        "only a column view creates one that sorts by its columns. Pass a model the sorter that its getSorter() returns " +
        "instead.",
    GtkListHeader: "a list creates one for each section header and passes it to its headerFactory.",
    GtkListItem: "a list creates one for each row and passes it to its factory.",
    GtkPrintContext: "a print operation creates one and passes it to the handlers of its signals.",
    GtkSourceAnnotations:
        "a source view uses only the annotations object it creates. Pass the element as the annotations prop of " +
        "<GtkSourceView> instead, and add providers to the object its ref receives.",
    GtkSourceCompletionContext:
        "a source view creates one for each completion and passes it to the methods of its completion providers.",
    GtkSourceGutter:
        "a source view shows only the gutters its getGutter() returns. Insert renderers into those in an effect instead.",
    GtkSourceGutterLines: "a source view creates one for each frame and passes it to the renderers of its gutters.",
    GtkSourceHover:
        "a source view uses only the hover its getHover() returns. Set the properties of that one and add providers to " +
        "it in an effect instead.",
    GtkSourceHoverContext:
        "a source view creates one for each hover and passes it to the methods of its hover providers.",
    GtkSourceHoverDisplay: "a source view creates its own and passes it to the methods of its hover providers.",
    GtkSourceLanguage:
        "only a GtkSource.LanguageManager creates one that highlights text. Pass a buffer the language that its " +
        "getLanguage() returns instead.",
    GtkSourceStyleScheme:
        "only a GtkSource.StyleSchemeManager creates one that has styles. Pass a buffer the scheme that its getScheme() " +
        "returns instead.",
    GtkTooltip:
        "GTK shows only the tooltip it passes to a widget's onQueryTooltip handler. Set the widget's tooltipText prop, or " +
        "change that tooltip in the handler, instead.",
    GtkTreeSelection:
        "a tree view uses only the selection its getSelection() returns. Set the mode of that one in an effect instead.",
    WebKitAutomationSession:
        "a WebKit.WebContext creates one for each automation session and passes it to its onAutomationStarted handler.",
    WebKitClipboardPermissionRequest: PERMISSION_REQUEST,
    WebKitColorChooserRequest: "a web view creates one and passes it to its onRunColorChooser handler.",
    WebKitDownload:
        "only WebKitGTK creates one that downloads. Call downloadUri() on a WebKit.NetworkSession or WebKit.WebView " +
        "instead.",
    WebKitEditorState: "a web view uses only the editor state its getEditorState() returns.",
    WebKitFaviconDatabase: "only getFaviconDatabase() on a WebKit.WebsiteDataManager returns one that has icons.",
    WebKitHitTestResult: "a web view creates one and passes it to its onContextMenu and onMouseTargetChanged handlers.",
    WebKitNavigationPolicyDecision: "a web view creates one and passes it to its onDecidePolicy handler.",
    WebKitOptionMenu: "a web view creates one and passes it to its onShowOptionMenu handler.",
    WebKitPointerLockPermissionRequest: PERMISSION_REQUEST,
    WebKitSecurityManager:
        "a WebKit.WebContext uses only the manager its getSecurityManager() returns. Register URI schemes with that one " +
        "in an effect instead.",
    WebKitWebResource:
        "a web view creates one for each resource it loads and passes it to its onResourceLoadStarted handler.",
    WebKitWebsiteDataAccessPermissionRequest: PERMISSION_REQUEST,
    WebKitWindowProperties: "a web view uses only the properties its getWindowProperties() returns.",
    WebKitXRPermissionRequest: PERMISSION_REQUEST,
};

const forTypes = (types: string[], config: ElementConfigOptions): Record<string, ElementConfigOptions> =>
    Object.fromEntries(types.map((type) => [type, config]));

const internal = (name: string): ModuleExport => ({ module: "@gtkx/react/internal", export: name });

const SINGLE_CHILD_CONFIG: ElementConfigOptions = { props: internal("ChildrenProps"), omittedProps: ["child"] };
const CONTENT_SETTER_CONFIG: ElementConfigOptions = { props: internal("ChildrenProps"), omittedProps: ["content"] };
/** The built-in props types that take the element's own type as their type argument, for callbacks that receive it. */
const SELF_TYPED_PROPS: ModuleExport[] = [internal("GtkDrawingAreaProps"), internal("GtkScaleProps")];

/**
 * The props that a built-in props type documents although the library documents their properties too. The generated
 * declaration of such a prop leaves out the library's description, so that editors show the one of the props type.
 */
const DOCUMENTED_PROPS: (ModuleExport & { props: string[] })[] = [
    { ...internal("GtkMediaFileElementProps"), props: ["file", "inputStream"] },
    { ...internal("GtkSvgElementProps"), props: ["playing", "resource"] },
    { ...internal("GtkWindowProps"), props: ["transientFor"] },
];

/**
 * Built-in GTK and Adwaita element metadata: base props, component wrappers, omitted properties,
 * and parent-created objects. Contains no behaviors and can be imported without loading GI bindings.
 */
const BUILTIN_ELEMENTS: Record<string, ElementConfigOptions> = {
    ...forTypes(SINGLE_CHILD_TYPES, SINGLE_CHILD_CONFIG),
    GtkListBoxRow: {
        ...SINGLE_CHILD_CONFIG,
        props: internal("GtkListBoxRowProps"),
    },
    GtkSearchBar: {
        ...SINGLE_CHILD_CONFIG,
        props: internal("GtkSearchBarProps"),
        component: internal("createSearchBarComponent"),
    },
    GtkEventControllerKey: {
        acceptedChildTypes: ["GtkIMContext"],
        props: internal("GtkEventControllerKeyProps"),
    },
    GtkMediaStream: {
        component: internal("createMediaStreamComponent"),
    },
    GtkMediaFile: {
        component: internal("createMediaFileComponent"),
        props: {
            ...internal("GtkMediaFileElementProps"),
            composition: "factory",
            constructOnly: ["file", "inputStream"],
        },
    },
    GtkSvg: {
        component: internal("createSvgComponent"),
        props: { ...internal("GtkSvgElementProps"), composition: "factory" },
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
    GtkShortcutsWindow: {
        acceptedChildTypes: ["GtkShortcutsSection"],
    },
    GtkLabel: {
        props: internal("ChildrenProps"),
    },
    GtkTextBuffer: {
        props: internal("GtkTextBufferProps"),
    },
    GtkSourceView: {
        props: internal("GtkSourceViewProps"),
    },
    GtkSourceMarkAttributes: {
        props: internal("GtkSourceMarkAttributesProps"),
    },
    GtkTextTag: {
        props: internal("GtkTextTagProps"),
    },
    GtkTextTagTable: {
        acceptedChildTypes: ["GtkTextTag"],
        props: internal("GtkTextTagTableProps"),
    },
    GtkTextChildAnchor: {
        props: { ...internal("GtkTextChildAnchorProps"), constructOnly: ["replacement"] },
    },
    GtkLayoutChild: {
        isLazy: true,
    },
    GtkOverlayLayoutChild: {
        props: internal("GtkOverlayLayoutChildProps"),
    },
    GtkStackPage: {
        isLazy: true,
        component: internal("createPageComponent"),
    },
    GtkNotebookPage: {
        isLazy: true,
        component: internal("createPageComponent"),
        props: internal("GtkNotebookPageProps"),
        omittedProps: ["tab"],
    },
    GtkAssistantPage: {
        isLazy: true,
        component: internal("createPageComponent"),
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
        props: internal("GtkFlowBoxProps"),
        component: internal("createFlowBoxComponent"),
    },
    GtkOverlay: {
        props: internal("GtkOverlayProps"),
        omittedProps: ["child"],
    },
    GtkShortcutController: {
        acceptedChildTypes: ["GtkShortcut"],
        props: internal("GtkShortcutControllerProps"),
    },
    GtkCallbackAction: {
        component: internal("createCallbackActionComponent"),
        props: { ...internal("GtkCallbackActionElementProps"), composition: "factory" },
    },
    GtkCustomLayout: {
        component: internal("createCustomLayoutComponent"),
        props: { ...internal("GtkCustomLayoutElementProps"), composition: "factory" },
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
        acceptedChildTypes: ["GtkWidget"],
        props: internal("GtkTextViewProps"),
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
            constructOnly: ["label", "action", "target", ...Object.keys(MENU_ITEM_ATTRIBUTES)],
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
    GtkTreeListModel: {
        component: internal("createTreeListModelComponent"),
        props: {
            ...internal("GtkTreeListModelElementProps"),
            composition: "factory",
            constructOnly: ["model", "createFunc"],
        },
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
        component: internal("createPageComponent"),
    },
    AdwTabPage: {
        isLazy: true,
        component: internal("createPageComponent"),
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
        props: internal("AdwSidebarProps"),
    },
    AdwSidebarSection: {
        acceptedChildTypes: ["AdwSidebarItem"],
        props: internal("ChildrenProps"),
    },
    AdwMultiLayoutView: {
        acceptedChildTypes: ["AdwLayout"],
        props: internal("AdwMultiLayoutViewProps"),
        component: internal("createMultiLayoutViewComponent"),
    },
    AdwDialog: {
        props: internal("AdwDialogProps"),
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
        props: internal("AdwCarouselProps"),
        component: internal("createCarouselComponent"),
    },
    AdwPreferencesPage: {
        acceptedChildTypes: ["AdwPreferencesGroup"],
        props: internal("ChildrenProps"),
    },
    AdwToastOverlay: {
        ...SINGLE_CHILD_CONFIG,
        props: internal("AdwToastOverlayProps"),
    },
    AdwPreferencesDialog: {
        acceptedChildTypes: ["AdwPreferencesPage", "AdwNavigationPage", "AdwToast"],
        props: internal("AdwPreferencesDialogProps"),
        component: internal("createPreferencesDialogComponent"),
    },
    AdwPreferencesWindow: {
        acceptedChildTypes: ["AdwPreferencesPage", "AdwNavigationPage", "AdwToast"],
        props: internal("AdwPreferencesDialogProps"),
        component: internal("createPreferencesWindowComponent"),
    },
    AdwPreferencesGroup: {
        props: internal("ChildrenProps"),
    },
    AdwTabView: {
        props: internal("ChildrenProps"),
    },
    AdwNavigationPage: {
        ...SINGLE_CHILD_CONFIG,
        props: internal("AdwNavigationPageProps"),
        component: internal("createNavigationPageComponent"),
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
    COMMITTED_PROPS,
    DOCUMENTED_PROPS,
    EXCLUSIVE_PROPS,
    EXPECTED_ANCESTORS,
    EXPECTED_PARENTS,
    FLAGGED_PROVIDED_OBJECTS,
    FLAGGED_REQUIRED_CONSTRUCT_PROPS,
    FLAGGED_UNSUPPORTED_PROPS,
    PROVIDED_OBJECTS,
    REQUIRED_CONSTRUCT_PROPS,
    REQUIRED_PARENTS,
    SELF_FILLED_PROPS,
    SELF_TYPED_PROPS,
    SET_PROPS,
    SETUP_PROPS,
    SHORTHAND_PROPS,
    SIBLING_NAME_PROPS,
    UNRESETTABLE_PROPS,
    UNSUPPORTED_PROPS,
    WIDGET_SHOWING_PROPS,
};
export { CONTROLLED_PROPS, defaultPropName, mergeControlledProps, type ControlledProp } from "./controlled-props.ts";
export type { ElementConfigOptions, ElementPropsExport, ModuleExport } from "./config.ts";
