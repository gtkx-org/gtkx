import type * as Adw from "@gtkx/gi/adw";
import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gio from "@gtkx/gi/gio";
import type * as GLib from "@gtkx/gi/glib";
import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { AnyClass, ArrayProp, FutureTypes, NativeInstance, TypedClass, TypedEnum } from "@gtkx/runtime";
import type { CSSProperties, ReactElement, ReactNode } from "react";

type ConstructOnlyMetadata<ConstructOnly extends PropertyKey> = Readonly<Record<ConstructOnly, true>>;

type GeneratedElementProps<Props, ConstructOnly extends PropertyKey = never> = Props & {
    readonly [constructOnlyProps]?: ConstructOnlyMetadata<ConstructOnly>;
};

type ConstructOnlyPropNames<Props> = typeof constructOnlyProps extends keyof Props
    ? keyof NonNullable<Props[typeof constructOnlyProps]>
    : never;

/** What a prop takes: `T` or `W` under `future.v3WiderPropTypes`, and only `T` without it. */
type WiderProp<T, W> = "v3WiderPropTypes" extends keyof FutureTypes ? T | W : T;

/** Text and GtkBuilder menu attributes of a menu item, written onto the item when it is inserted. */
type MenuItemAttributes = {
    /** Text shown for the entry, or the heading of the submenu or section it introduces. */
    label?: string | null;
    /**
     * Detailed action name the entry activates, ignored when `submenu` or `section` is given. An action with a
     * parameter takes it in `target`, or in the name as GVariant text, as in `win.open('todo.md')`. A name GLib cannot
     * parse throws. The entry is grayed out while the action is disabled, or when the type of the target is not the
     * action's parameter type.
     */
    action?: string | null;
    /**
     * Value the entry passes to its action as the parameter, as `actionTarget` does on a button. It replaces a target
     * written in `action`, where the spelling of a number sets its type: `2` is an int32 and `2.0` a double.
     */
    target?: GLib.Variant | null;
    /**
     * ID of a widget placed in the entry instead of a label: the `customChildren` key of the
     * `GtkPopoverMenu`, `GtkPopoverMenuBar` or `GtkMenuButton` showing the menu.
     */
    custom?: string | null;
    /** Hides the entry while its action is disabled or missing, or in a macOS menu bar. */
    hiddenWhen?: "action-disabled" | "action-missing" | "macos-menubar" | null;
    /** Accelerator shown beside the entry, in `Gtk.acceleratorParse` syntax such as `<Control>n`. */
    accel?: string | null;
    /**
     * Name of the icon shown for the entry or the submenu it opens or, under `future.v3WiderPropTypes`, a `Gio.Icon`.
     * A popover menu shows it only when there is no `label`.
     */
    icon?: WiderProp<string, NativeInstance<Gio.Icon>> | null;
    /**
     * Name of the icon shown instead of the label in a section displayed as a row of buttons or, under
     * `future.v3WiderPropTypes`, a `Gio.Icon`.
     */
    verbIcon?: WiderProp<string, NativeInstance<Gio.Icon>> | null;
    /**
     * Whether `label` is Pango markup. GTK still shows the tags as text in the heading of a section, in the title of
     * an open submenu and in the top-level entries of a `GtkPopoverMenuBar`.
     */
    useMarkup?: boolean | null;
    /** Name of a boolean action tracking whether the entry's submenu is open. */
    submenuAction?: string | null;
    /** Shows the section the entry introduces as a row of buttons. */
    displayHint?: "horizontal-buttons" | "circular-buttons" | "inline-buttons" | null;
    /** Text direction of a section the entry introduces with the `horizontal-buttons` hint. */
    textDirection?: "rtl" | "ltr" | "none" | null;
};

/** One entry of a `GMenu`'s `items` prop; `submenu` and `section` nest further menus. */
type MenuItem = MenuItemAttributes & {
    /** Entries of a separate menu the labelled entry opens, or an existing model of that menu. */
    submenu?: ArrayProp<MenuItem> | NativeInstance<Gio.MenuModel>;
    /**
     * Entries appended below the label as an inline section, or an existing model that holds them, such as one a
     * library returns. Used only when `submenu` is absent.
     */
    section?: ArrayProp<MenuItem> | NativeInstance<Gio.MenuModel>;
};

/** One Visual Format Language block applied to a `Gtk.ConstraintLayout`. */
type VflConstraints = {
    /** Format lines, each describing every constraint on one row or column. */
    lines: ArrayProp<string>;
    /** Default horizontal spacing the `-` operator stands for; defaults to 0. */
    hspacing?: number;
    /** Default vertical spacing the `-` operator stands for; defaults to 0. */
    vspacing?: number;
    /** Targets the view names in `lines` refer to; defaults to none. */
    views?: Map<string, Gtk.ConstraintTarget>;
};

/** One mark on a `Gtk.Scale`. */
type ScaleMark = {
    /** Point on the scale the mark is drawn at; defaults to 0. */
    value?: number;
    /** Side of the scale the mark and its label sit on. */
    position: Gtk.PositionType;
    /** Pango markup drawn beside the mark, or `null` for an unlabelled one. */
    markup?: string | null;
};

/** One labelled offset on a `Gtk.LevelBar`. */
type LevelBarOffset = {
    /** Style class applied to the bar's blocks while the value falls in this offset's interval. */
    name: string;
    /** Upper bound of that interval; defaults to 0. */
    value?: number;
};

/** One credit section on a `Gtk.AboutDialog`. */
type CreditSection = {
    /** Heading the names are listed under. */
    sectionName: string;
    /** Names listed in the section. */
    people: ArrayProp<string>;
};

/** One additional link in an `Adw.AboutDialog`. */
type AboutDialogLink = {
    /** Link label, with underscores marking mnemonics. */
    title: string;
    /** Address opened when the link is activated. */
    url: string;
};

/** One credit or acknowledgement section in an `Adw.AboutDialog`. */
type AboutDialogSection = {
    /** Optional section heading. */
    name?: string | null;
    /** Names, email addresses or links in the format accepted by libadwaita. */
    people: ArrayProp<string>;
};

/** One legal section in an `Adw.AboutDialog`. */
type AboutDialogLegalSection = {
    /** Heading of the section. */
    title: string;
    /**
     * Copyright information as Pango markup; escape plain text from outside the app with
     * `GLib.markupEscapeText(text, -1)`.
     */
    copyright?: string | null;
    /** Built-in license, or `Gtk.License.CUSTOM` when supplying `license`. */
    licenseType: Gtk.License;
    /**
     * Custom license text as Pango markup, ignored for built-in licenses; escape plain text from outside the app with
     * `GLib.markupEscapeText(text, -1)`.
     */
    license?: string | null;
};

/** One related application in an `Adw.AboutDialog`. */
type AboutDialogOtherApp = {
    /** Application ID, also used to look up its icon. */
    appid: string;
    /** Application name. */
    name: string;
    /** Short description of the application. */
    summary: string;
};

/** Content that the items of an `Adw.Sidebar`, or the tabs of an `Adw.TabBar` or `Adw.TabOverview`, accept in a drop. */
type DropTargetSetup = {
    /** Supported drag actions. */
    actions: Gdk.DragAction;
    /** GTypes or generated classes accepted by the target. */
    types: ArrayProp<GObject.Type | AnyClass<TypedClass> | TypedEnum> | BigUint64Array;
};

/** @deprecated Since 2.15. Use `DropTargetSetup`. It will be removed in 3.0. */
type TabExtraDropTarget = DropTargetSetup;

/** One command-line option a `Gtk.Application` accepts. */
type MainOption = {
    /** Name the option is spelled with after two dashes, such as `verbose` for `--verbose`. */
    longName: string;
    /** Single character the option is spelled with after one dash, such as `v` for `-v`; defaults to none. */
    shortName?: string | null;
    /** How the option itself is parsed and listed; defaults to `GLib.OptionFlags.NONE`. */
    flags?: GLib.OptionFlags;
    /**
     * Type of argument the option takes; defaults to `GLib.OptionArg.NONE`, meaning it takes none. Read the value of
     * a `GLib.OptionArg.STRING` option with `options.lookupValue("name", null)?.getString()[0]`; other argument types
     * arrive as other variant types, read with the matching getter or `unpack()`.
     */
    arg?: GLib.OptionArg;
    /** Text describing the option in `--help`. */
    description: string;
    /** Placeholder standing for the option's argument in `--help`; defaults to none. */
    argDescription?: string | null;
};

/** One accelerator binding on a `Gtk.Application`. */
type ActionAccel = {
    /**
     * Action the accelerators activate, such as `app.quit` or `win.open('file')`. The spelling of a number in the name
     * sets its type, `2` for an int32 and `2.0` for a double, and the keys do nothing when that is not the action's
     * parameter type. `Gio.Action.printDetailedName` writes the name from a `GLib.Variant`.
     */
    detailedActionName: string;
    /** Accelerators in `Gtk.acceleratorParse` syntax, cleared when the entry goes away. */
    accels: ArrayProp<string>;
};

/** The drag icon of a `Gtk.DragSource`, with its hotspot. */
type DragSourceIcon = {
    /** Image shown under the pointer during the drag; defaults to none. */
    paintable?: Gdk.Paintable | null;
    /** Horizontal offset of the pointer within the image; defaults to 0. */
    hotX?: number;
    /** Vertical offset of the pointer within the image; defaults to 0. */
    hotY?: number;
};

/** Elements, in arrays or not, and the empty values that React renders nothing for. */
type SlotElements = ReactElement | readonly SlotElements[] | boolean | null | undefined;
/** What a slot beside `children` takes: no text or number under `future.v3ExactPropTypes`, and any node without it. */
type SlotNode = "v3ExactPropTypes" extends keyof FutureTypes ? SlotElements : ReactNode;

/** Props of an element that accepts children. */
type ChildrenProps = {
    /**
     * Elements attached to the element's default child slot, or its text for elements that hold text. A child takes the
     * place of a prop that shows something else there, such as a button's `label` or a menu button's `menuModel`, and
     * the prop's value returns when the child leaves.
     */
    children?: ReactNode;
};

/** Paint and typography declarations GTK4 CSS accepts, spelled the way React DOM spells them. */
type StyleProperties = Pick<
    CSSProperties,
    | "animation"
    | "animationDelay"
    | "animationDirection"
    | "animationDuration"
    | "animationFillMode"
    | "animationIterationCount"
    | "animationName"
    | "animationPlayState"
    | "animationTimingFunction"
    | "background"
    | "backgroundBlendMode"
    | "backgroundClip"
    | "backgroundColor"
    | "backgroundImage"
    | "backgroundOrigin"
    | "backgroundPosition"
    | "backgroundRepeat"
    | "backgroundSize"
    | "border"
    | "borderBottom"
    | "borderBottomColor"
    | "borderBottomLeftRadius"
    | "borderBottomRightRadius"
    | "borderBottomStyle"
    | "borderBottomWidth"
    | "borderColor"
    | "borderImage"
    | "borderImageRepeat"
    | "borderImageSlice"
    | "borderImageSource"
    | "borderImageWidth"
    | "borderLeft"
    | "borderLeftColor"
    | "borderLeftStyle"
    | "borderLeftWidth"
    | "borderRadius"
    | "borderRight"
    | "borderRightColor"
    | "borderRightStyle"
    | "borderRightWidth"
    | "borderStyle"
    | "borderTop"
    | "borderTopColor"
    | "borderTopLeftRadius"
    | "borderTopRightRadius"
    | "borderTopStyle"
    | "borderTopWidth"
    | "borderWidth"
    | "boxShadow"
    | "caretColor"
    | "color"
    | "filter"
    | "font"
    | "fontFamily"
    | "fontFeatureSettings"
    | "fontKerning"
    | "fontSize"
    | "fontStretch"
    | "fontStyle"
    | "fontVariant"
    | "fontVariantAlternates"
    | "fontVariantCaps"
    | "fontVariantEastAsian"
    | "fontVariantLigatures"
    | "fontVariantNumeric"
    | "fontVariantPosition"
    | "fontVariationSettings"
    | "fontWeight"
    | "letterSpacing"
    | "lineHeight"
    | "margin"
    | "marginBottom"
    | "marginLeft"
    | "marginRight"
    | "marginTop"
    | "minHeight"
    | "minWidth"
    | "opacity"
    | "outline"
    | "outlineColor"
    | "outlineOffset"
    | "outlineStyle"
    | "outlineWidth"
    | "padding"
    | "paddingBottom"
    | "paddingLeft"
    | "paddingRight"
    | "paddingTop"
    | "textDecoration"
    | "textDecorationColor"
    | "textDecorationLine"
    | "textDecorationStyle"
    | "textShadow"
    | "textTransform"
    | "transform"
    | "transformOrigin"
    | "transition"
    | "transitionDelay"
    | "transitionDuration"
    | "transitionProperty"
    | "transitionTimingFunction"
>;

/** Custom properties, such as `"--accent-bg-color"`, which the widget and its descendants read through `var()`. */
type CustomProperties = Partial<Record<`--${string}`, string | number>>;
/**
 * Style declarations for one widget, as its `style` prop takes them. Declare it as the return type of a function that
 * builds a style, so that TypeScript checks the declarations it returns.
 */
type Style = StyleProperties & CustomProperties & Partial<Record<`&${string}`, StyleProperties & CustomProperties>>;
/** Existing action groups by the prefix their actions are addressed by. */
type ActionGroupsByPrefix = Readonly<Record<string, Gio.ActionGroup | null | undefined>>;

/** Props of a `Gtk.Widget` element, including the objects it takes through a method call rather than a property. */
type GtkWidgetProps = {
    /**
     * Text direction of this widget alone; `null`, omission or `Gtk.TextDirection.NONE` restores GTK's default
     * direction. Its children keep the default direction, and so do the icon and the label that a widget creates itself.
     * To give a button's icon a direction, render a `GtkImage` with its own `textDirection` in place of `iconName`.
     */
    textDirection?: Gtk.TextDirection | null | undefined;
    /**
     * `Gtk.EventController` elements added to the widget in the order they are rendered. Within one propagation phase,
     * GTK runs the most recently added controller first, so the last element handles an event first, and a controller
     * that is not a gesture keeps an event it handles from the others. A `Gtk.ShortcutController` whose scope is
     * `MANAGED` or `GLOBAL` has no place in this order: it runs with the controllers of the ancestor that
     * [`Gtk.ShortcutScope`](https://docs.gtk.org/gtk4/enum.ShortcutScope.html) names.
     *
     * A controller whose element is removed leaves the widget once the signal handlers that are running have returned.
     *
     * A `Gtk.EventControllerKey` on a `Gtk.TextView` gets a key before the view's input method, and one on an entry does
     * so in the capture phase. Its handler then also takes the Enter, Tab and arrow keys of a user who is composing a
     * character. On a text view, return `false` while the last text passed to `onPreeditChanged` is not empty. On an
     * entry, keep the default phase for Up, Down, Tab and Escape, and use `onActivate` for Enter. For a key that the
     * entry handles itself, such as Backspace, add the controller to the widget that the entry's `getDelegate` returns.
     */
    controllers?: SlotNode | null | undefined;
    /**
     * `Gio.ActionGroup` elements inserted into the widget, each under its own `prefix`, or an object that maps each
     * prefix to a group that already exists. The widget and its descendants reach their actions. The application's
     * `actionAccels` run them only when the widget is a window: on any other widget, bind their keys with a
     * `GtkShortcutController` in its `controllers`.
     *
     * A `Gtk.ApplicationWindow` is an action group too, so another window can run the `win` actions of a document
     * window.
     *
     * @example
     * ```tsx
     * const Inspector = ({ documentWindow }: { documentWindow: Gtk.ApplicationWindow }) => (
     *     <GtkWindow title="Inspector" actionGroups={{ win: documentWindow }}>
     *         <GtkButton label="Save" actionName="win.save" />
     *     </GtkWindow>
     * );
     * ```
     */
    actionGroups?: SlotNode | ActionGroupsByPrefix | null | undefined;
    /**
     * Style declarations applied to this widget alone, outranking any class in `cssClasses`. A number becomes a
     * length in pixels, so `minHeight: 48` becomes `min-height: 48px`, except in properties that take a plain number,
     * such as `opacity` and `fontWeight`, and in custom properties; give other units as strings.
     *
     * A key starting with `&` nests a block under a selector derived from the widget, such as `"&:hover"`. The rest of
     * the selector matches GTK's [CSS node names](https://docs.gtk.org/gtk4/css-overview.html#css-nodes), which each
     * widget's API documentation lists, so `"& label"` matches the label inside a button. GTK4 CSS covers paint and
     * typography only, so layout properties such as `display`, `width` and `gap` are absent; use the widget's own
     * layout props instead.
     *
     * GTKX applies the declarations through a generated class it adds to the widget and manages; leave that class in
     * place. `null` or omission removes the declarations.
     */
    style?: Style | null | undefined;
    textChildAnchor?: Gtk.TextChildAnchor | undefined;
} & ChildrenProps;

/** Props of an action group placed in a widget's `actionGroups` slot. */
type ActionGroupProps = {
    /** Prefix the group's actions are addressed by, such as `win`; defaults to the empty string. */
    prefix?: string | null | undefined;
};

/** Props of an element implementing `Gio.ActionMap`. */
type ActionMapProps = {
    /** `Gio.Action` elements added to the map, removed again by their `name`. */
    actions?: SlotNode | null | undefined;
};

/** Props of a `Gio.Menu` element. */
type MenuProps = {
    /**
     * Entries of the menu. A change replaces only the entries that differ, and a change inside a `submenu` or
     * `section` keeps the entry that holds it, so an open menu stays open.
     */
    items?: ArrayProp<MenuItem> | null | undefined;
} & ChildrenProps;

/**
 * Props of a `Gio.MenuItem` element. A menu keeps a copy of each item, so a changed prop other than a callback builds a
 * new item, which takes the place of the entry and reaches the `ref`. That includes the props that element behaviors
 * add.
 */
type MenuItemProps = MenuItemAttributes & {
    /**
     * `GMenu` that the entry opens, or an existing model. Another model, or an element of another type or with another
     * `key`, replaces the entry. A component passed here must render its `GMenu` from the start and keep it, because
     * the entry does not follow a later one.
     */
    submenu?: SlotNode | NativeInstance<Gio.MenuModel>;
    /**
     * `GMenu` or existing model whose entries the menu shows below the label, as a section. The rules of `submenu`
     * apply to it too.
     */
    section?: SlotNode | NativeInstance<Gio.MenuModel>;
};

/** Props of an element whose generated menu shows widgets in its `custom` items. */
type CustomChildrenProps = {
    /**
     * Widgets shown in the menu, keyed by the `custom` attribute of the item each one replaces, like
     * `<child type="ID">` in GtkBuilder. They stay in place when the menu model or its items change. A key that no
     * item's `custom` attribute names leaves its widget out of the menu.
     */
    customChildren?: Record<string, SlotNode> | null | undefined;
};

/** Props of a `Gtk.Window` element and its subclasses. */
type GtkWindowProps = {
    /**
     * Whether the window is shown. GTKX presents the window when it mounts unless `visible` is `false`, or `visible`
     * is absent and `defaultVisible` is `false`; a window rendered with `visible={false}` stays hidden until `visible`
     * becomes `true`. A hidden `Activity` around the element hides the window too, and its reveal shows the same window
     * again, with the popovers and menus that were open in it.
     */
    visible?: boolean | undefined;
    /**
     * Window the window stays above as its transient parent. Except on an application window, it defaults to the
     * nearest window ancestor; another window makes that one the parent, and `null` keeps the window independent.
     */
    transientFor?: NativeInstance<Gtk.Window> | null | undefined;
} & ChildrenProps;

/** Props of a `Gtk.MenuButton` element. */
type GtkMenuButtonProps = CustomChildrenProps & ChildrenProps;

/** Props of a `Gtk.SearchBar` element, whose `children` is the content it reveals. */
type GtkSearchBarProps = {
    /**
     * Entry the bar drives, as `connectEntry` connects it: Escape in the entry ends search mode, enabling search mode
     * focuses the entry, and keys typed in `keyCaptureWidget` go to it. GTK connects an entry that is the bar's direct
     * child itself; name one placed deeper, such as in a box beside other buttons. `null`, or removing the prop after
     * passing an entry, disconnects the bar's entry, even one GTK connected.
     *
     * @example
     * ```tsx
     * const [entry, setEntry] = useState<Gtk.SearchEntry | null>(null);
     *
     * <GtkSearchBar
     *     entry={entry}
     *     searchModeEnabled={open}
     *     onNotifySearchModeEnabled={setOpen}
     *     keyCaptureWidget={view}
     * >
     *     <AdwClamp>
     *         <GtkBox spacing={6}>
     *             <GtkSearchEntry ref={setEntry} hexpand />
     *             <GtkToggleButton iconName="folder-open-symbolic" />
     *         </GtkBox>
     *     </AdwClamp>
     * </GtkSearchBar>
     * ```
     */
    entry?: NativeInstance<Gtk.Editable> | null | undefined;
} & ChildrenProps;

type AdwToggleGroupProps = ChildrenProps &
    (
        | { active?: Adw.ToggleGroup["active"] | undefined; activeName?: never }
        | { activeName?: Adw.ToggleGroup["activeName"] | undefined; active?: never }
    );

/** Props of a `Gtk.ShortcutController` element. */
type GtkShortcutControllerProps = {
    /** `Gtk.Shortcut` elements the controller watches for. */
    children?: ReactNode;
    /** @deprecated Since 2.14. Pass the shortcuts as `children`. It will be removed in 3.0. */
    shortcuts?: SlotNode | null | undefined;
};

/** Props of a `Gtk.EventControllerKey` element. */
type GtkEventControllerKeyProps = {
    /**
     * Input method the controller passes key events to before reporting them, a `Gtk.IMContext` element such as
     * `GtkIMMulticontext`, as `setImContext` sets it. The controller's widget is the input method's client widget
     * while the widget is realized. Unrealizing the widget or removing the element unsets both, once the signal
     * handlers that are running have returned.
     *
     * GTK can ask for the text around the cursor in the call that inserts text, before React commits the state that
     * `onCommit` sets. When `onRetrieveSurrounding` answers from state, set that state inside `flushSync` in the input
     * method's handlers. Otherwise the answer lacks the inserted text, and the user can lose characters.
     *
     * @example
     * ```tsx
     * <GtkDrawingArea
     *     focusable
     *     controllers={
     *         <GtkEventControllerKey onKeyPressed={onKeyPressed}>
     *             <GtkIMMulticontext
     *                 onCommit={(text) => dispatch({ type: "input", text })}
     *                 onPreeditChanged={(im) => setPreedit(im.getPreeditString()[0])}
     *             />
     *         </GtkEventControllerKey>
     *     }
     * />
     * ```
     */
    children?: ReactNode;
};

type GtkCallbackActionElementProps = {
    callback: Gtk.ShortcutFunc;
};

/** Callbacks defining a `Gtk.CustomLayout`; updates keep the native layout instance. */
type GtkCustomLayoutElementProps = {
    /**
     * Returns whether the widget's height depends on its width or its width on its height, usually the mode of its
     * child. With the default, `Gtk.SizeRequestMode.CONSTANT_SIZE`, `measure` always receives `-1` as `forSize`, so
     * content that wraps gets the height of one line.
     */
    requestMode?: Gtk.CustomRequestModeFunc | null | undefined;
    /**
     * Computes the owning widget's sizes, returned as `[minimum, natural, minimumBaseline, naturalBaseline]`. A new
     * callback on a later render invalidates the measurements without replacing the layout, so an inline callback can
     * read current props.
     */
    measure: Gtk.CustomMeasureFunc;
    /** Allocates the owning widget's children. */
    allocate: Gtk.CustomAllocateFunc;
};

type GtkShortcutTriggerElementProps = {
    accelerator: string;
} & GeneratedElementProps<object, "accelerator">;

/**
 * Props of a `Gtk.MediaFile` element, which opens its source when it is created. Its playback and audio state are the
 * stream's own props, such as `playing`, `muted`, `volume` and `loop`. A `GtkVideo` given the stream sets its `loop`
 * to the video's own, so pass `loop` to the video there. The stream pauses when the element unmounts.
 *
 * @example
 * ```tsx
 * const QuickLook = ({ file, playing }: { file: Gio.File; playing: boolean }) => (
 *     <GtkVideo loop mediaStream={<GtkMediaFile file={file} muted playing={playing} />} />
 * );
 * ```
 */
type GtkMediaFileElementProps = {
    /**
     * File the stream plays. A file with another URI builds a new media file and closes the one it replaces, so a
     * widget showing the stream switches to the new one; a new `Gio.File` for the same URI keeps the stream.
     */
    file?: Gio.File | null | undefined;
    /**
     * Stream of media data played when there is no `file` or, under `future.v3WiderPropTypes`, an element that creates
     * the stream. Changing the stream throws: give the `GtkMediaFile` a `key` that changes with it.
     */
    inputStream?: WiderProp<Gio.InputStream, ReactElement> | null | undefined;
};

/**
 * Props of a `Gtk.Svg` element. SVG with other bytes, another `resource` or other `features` builds a new object, which
 * the widget showing the element switches to and the `ref` receives. Loading reports what it cannot parse to `onError`.
 *
 * @example
 * ```tsx
 * const Sketch = ({ text, isPlaying }: { text: string; isPlaying: boolean }) => (
 *     <GtkPicture paintable={<GtkSvg bytes={Buffer.from(text)} playing={isPlaying} />} />
 * );
 * ```
 */
type GtkSvgElementProps = {
    /** SVG to show, such as `Buffer.from(text)`. It takes the place of `resource`. */
    bytes?: GLib.Bytes | Uint8Array | null | undefined;
    /** Resource to load the SVG from. */
    resource?: string | null | undefined;
    /**
     * Whether the animations of the SVG run. They run on the frame clock of the widget that takes the element as a prop,
     * such as the `paintable` of a `GtkPicture`, and pause while that widget is not on screen. To play an SVG that a
     * widget gets as an object, such as the one in the element's `ref`, give it the widget's frame clock with
     * `setFrameClock`.
     */
    playing?: boolean | undefined;
};

/** Props of a `Gtk.Overlay` element, whose `children` is the widget the overlays sit above. */
type GtkOverlayProps = {
    /** Widgets stacked over the main child. A `GtkOverlayLayoutChild` around one gives it a `position`. */
    overlay?: SlotNode | null | undefined;
} & ChildrenProps;

/** A size in pixels. */
type OverlaySize = { width: number; height: number };

/** A place in a `Gtk.Overlay`, in pixels from its top left corner, rounded to whole ones. */
type OverlayChildPosition = {
    x: number;
    y: number;
    /** Width of the child, which gets at least its minimum one; defaults to its natural width. */
    width?: number | undefined;
    /** Height of the child, which gets at least its minimum one; defaults to its natural height at its width. */
    height?: number | undefined;
};

/** Props of a `Gtk.OverlayLayoutChild` element, around a widget in the `overlay` of a `GtkOverlay`. */
type GtkOverlayLayoutChildProps = {
    /**
     * Returns the place of the widget from the size of the overlay, `area`, and the `natural` size of the widget. The
     * place may lie outside the overlay. Without it, the widget's alignment and margins place it. A widget that
     * `onGetChildPosition` of the overlay places stays where that puts it. GTK calls `position` each time it lays the
     * overlay out, so it must be quick and must not set state.
     *
     * To move the widget with a spring, wrap `GtkOverlayLayoutChild` with `animated` of `@gtkx/animated` and interpolate
     * the function, such as `position={x.to((left) => () => ({ x: left, y: 0 }))}`. Each step lays the overlay out again,
     * while each step of a `transform` in `style` makes GTK style every widget on the display again.
     *
     * @example
     * ```tsx
     * <GtkOverlay
     *     overlay={pins.map(({ id, x, y }) => (
     *         <GtkOverlayLayoutChild
     *             key={id}
     *             position={(area, natural) => ({
     *                 x: x * area.width - natural.width / 2,
     *                 y: y * area.height - natural.height / 2,
     *             })}
     *         >
     *             <GtkButton label={id} />
     *         </GtkOverlayLayoutChild>
     *     ))}
     * >
     *     <GtkPicture paintable={photo} />
     * </GtkOverlay>
     * ```
     */
    position?: ((area: OverlaySize, natural: OverlaySize) => OverlayChildPosition) | null | undefined;
};

/** Props of a `Gtk.TextView` element. */
type GtkTextViewProps = {
    /**
     * Popovers of the view, and widgets shown in its text, each at the anchor given as its `textChildAnchor`. Anchor
     * widgets this way in a view that shares the buffer of another one, because a `GtkTextChildAnchor` element shows
     * its child in only one view.
     *
     * A `GtkTextBuffer` child is deprecated since 2.13. Pass it as `buffer`. It will be removed in 3.0.
     */
    children?: ReactNode;
    /**
     * Widgets shown over the text, which scroll with it. Each is at the place that the `GtkTextViewOverlayChild` around
     * it gives, or at the start of the text without one. Without Glitter, GTK stops sending clicks, scrolls and drops to
     * the widgets that the text already has when the first of these appears.
     */
    overlay?: SlotNode | null | undefined;
};

/** A place in a text view, in buffer coordinates, as `Gtk.TextView.getIterLocation` returns it. */
type TextViewOverlayPosition = { x: number; y: number };

/** Props of {@link GtkTextViewOverlayChild}. */
type GtkTextViewOverlayChildProps = {
    /**
     * Returns the place for the top left corner of the widget. GTKX calls it once for every frame, after GTK lays the
     * text out, so the widget follows its text as the user edits it. It must be quick and must not set state.
     */
    position: (view: Gtk.TextView) => TextViewOverlayPosition;
    /** The widget shown over the text. */
    children?: ReactNode;
};

/** Props of a `Gtk.TextTag` element. */
type GtkTextTagProps = {
    /**
     * The text that the tag styles. Elements with the same `name` in a buffer share one native tag, which has the props
     * of the last of them, so give each style a name when it styles many ranges of a text. The style of a tag
     * inside another one wins over the style of the outer tag, because GTKX gives it a higher priority in the buffer.
     *
     * The `name` of an element cannot change. Leave it out of a tag whose style changes, such as that of a paragraph
     * which the user turns into a heading: the tag then takes the new style in place, and the widgets in its text keep
     * their state.
     */
    children?: ReactNode;
};

/** Props of a `Gtk.TextBuffer` element. */
type GtkTextBufferProps = {
    /**
     * The text of the buffer, with `GtkTextTag` elements around the parts they style. A `GtkTextMark` or a
     * `GtkSourceMark` between the parts marks that place, and moves with the text around it.
     *
     * @example
     * ```tsx
     * <GtkSourceBuffer>
     *     {before}
     *     <GtkSourceMark category="breakpoint" />
     *     {after}
     * </GtkSourceBuffer>
     * ```
     */
    children?: ReactNode;
};

/** Props of a `GtkSource.View` element. */
type GtkSourceViewProps = {
    /**
     * `GtkSourceMarkAttributes` elements, which give the marks of a `category` their icon and line color. The icons
     * show with `showLineMarks`. When several marks share a line, the icon of the category with the highest
     * `priority` is on top. A change on a view that is already drawn shows once the view draws the line again.
     *
     * @example
     * ```tsx
     * <GtkSourceView
     *     showLineMarks
     *     markAttributes={
     *         <>
     *             <GtkSourceMarkAttributes category="breakpoint" priority={1} iconName="media-record-symbolic" />
     *             <GtkSourceMarkAttributes category="error" background={red} />
     *         </>
     *     }
     *     buffer={<GtkSourceBuffer>{source}</GtkSourceBuffer>}
     * />
     * ```
     */
    markAttributes?: SlotNode | null | undefined;
};

/** Props of a `GtkSource.MarkAttributes` element in the `markAttributes` of a source view. */
type GtkSourceMarkAttributesProps = {
    /** Category of the marks that the element is for, as the `category` of a `GtkSourceMark` names it. */
    category?: string | null | undefined;
    /** Priority of the category among the marks of a line; defaults to 0, the lowest. */
    priority?: number | null | undefined;
};

/** Props of a `Gtk.TextTagTable` element. */
type GtkTextTagTableProps = {
    /**
     * `Gtk.TextTag` elements, without text of their own, that a buffer applies by `name`. The style of a later tag wins
     * over the style of an earlier one. A `name` must differ from those of the other tags in the table and of the tags
     * around the text of its buffers. A tag that an `Activity` hides leaves the table, which takes it off the text it
     * was applied to and frees its name for a tag that the same render adds.
     */
    children?: ReactNode;
};

/** Props of a `Gtk.ConstraintLayout` element. */
type GtkConstraintLayoutProps = {
    /** `Gtk.Constraint` elements added to the layout. */
    constraints?: SlotNode | null | undefined;
    /** `Gtk.ConstraintGuide` elements added to the layout as invisible spacers. */
    guides?: SlotNode | null | undefined;
    /** Visual Format Language blocks whose constraints are added alongside `constraints`. */
    vfl?: ArrayProp<VflConstraints> | null | undefined;
};

/**
 * Props of `GtkTextChildAnchor`, which embeds either a child widget or a paintable in a text buffer.
 *
 * GTK cannot move an anchor within its buffer, so a render that moves a keyed anchor past another anchor of the same
 * buffer throws and leaves the buffer as it was. Give the anchor that moves a new key so it is created anew.
 *
 * The bottom edge of the widget is on the baseline of the text, so a text inside the widget is higher than the text
 * around it, whatever the widget's `valign`. To lower the widget, put the anchor in a `GtkTextTag` with a negative
 * `rise`, such as `rise={-12 * Pango.SCALE}` for 12 pixels.
 */
type GtkTextChildAnchorProps = {
    /** Image inserted into the buffer instead of an anchored widget; giving both is an error. */
    paintable?: Gdk.Paintable | null | undefined;
    /** Character the buffer's text holds in place of the anchor; a string of any other length is an error. */
    replacement?: string | undefined;
} & ChildrenProps;

/**
 * Props of a `Gtk.HeaderBar`, `Adw.HeaderBar` or `Gtk.ActionBar` element. An element that appears before others in
 * `start`, `end` or `children` ends a press or a drag on them, because GTKX takes them out of the bar and adds them
 * again; elements in a `GtkBox` in the slot keep the press.
 */
type GtkHeaderBarProps = {
    /**
     * Widgets packed at the start of the bar. The element packs its `children` there too, so pass widgets whose
     * relative order matters through only one of `children` and `start`.
     */
    start?: SlotNode | null | undefined;
    /** Widgets packed at the end of the bar, in the reverse of the JSX order: the first one is the last in the bar. */
    end?: SlotNode | null | undefined;
};

/**
 * Props of a `Gtk.ActionBar` element. An element that appears before others in `start`, `end` or `children` ends a press
 * or a drag on them, because GTKX takes them out of the bar and adds them again; elements in a `GtkBox` in the slot keep
 * the press.
 */
type GtkActionBarProps = {
    /** Widget shown in the middle of the bar. */
    center?: SlotNode | null | undefined;
} & GtkHeaderBarProps;

/** Props of a `Gtk.Notebook` element, whose `children` are its pages. */
type GtkNotebookProps = {
    /** Widget shown before the tabs. */
    actionStart?: SlotNode | null | undefined;
    /** Widget shown after the tabs. */
    actionEnd?: SlotNode | null | undefined;
} & ChildrenProps;

/** Props of a `Gtk.NotebookPage` element. */
type GtkNotebookPageProps = {
    /** Widget shown as the page's tab in place of its `tabLabel` text. */
    tab?: SlotNode | null | undefined;
};

/** Props of a `Gtk.Scale` element. */
type GtkScaleProps<Self = Gtk.Scale> = {
    /** Marks drawn along the scale where its range puts them, cleared and re-added whenever the list changes. */
    marks?: ArrayProp<ScaleMark> | null | undefined;
    /**
     * Returns the text that the scale shows for a value while `drawValue` is on. A scale without this function shows the
     * number with `digits` decimal places. GTK also calls it with both ends of the range, to reserve room for the text.
     */
    formatValueFunc?: ((scale: Self, value: number) => string) | null | undefined;
};

/** Props of a `Gtk.ListBox` element. */
type GtkListBoxProps = {
    /**
     * Index of the row to select, which unselects every other; a negative index or `null` selects none, and a
     * non-integer throws a `RangeError`. Until that row exists, the current selection stays, and the index applies once
     * it does. Re-applied whenever the box's own selection drifts from it, so update the value from `onRowSelected`,
     * which reports native selection changes but not GTKX's own updates or rows a commit removes, to keep a new
     * selection. Left alone while the prop is absent.
     */
    selectedIndex?: number | null | undefined;
    /** Widget shown in place of the rows while the box has none to show. */
    placeholder?: SlotNode | null | undefined;
} & ChildrenProps;

/** Props of a `Gtk.ListBoxRow` element. */
type GtkListBoxRowProps = {
    /**
     * Widget shown above the row, such as the title of the group that the row starts. It follows the row when the row
     * moves, and leaves with it. The list shows headers through its header function, so an app that calls
     * `setHeaderFunc()` on the list replaces them.
     *
     * @example
     * ```tsx
     * <GtkListBox>
     *     {contacts.map(({ id, name }, index) => (
     *         <GtkListBoxRow
     *             key={id}
     *             header={name[0] === contacts[index - 1]?.name[0] ? null : <GtkLabel label={name[0]} />}
     *         >
     *             <GtkLabel label={name} />
     *         </GtkListBoxRow>
     *     ))}
     * </GtkListBox>
     * ```
     */
    header?: SlotNode | null | undefined;
} & ChildrenProps;

/** Props of a `Gtk.FlowBox` element. */
type GtkFlowBoxProps = {
    /**
     * Index of the child to select, which unselects every other; a negative index or `null` selects none, and a
     * non-integer throws a `RangeError`. Until that child exists, the current selection stays, and the index applies
     * once it does. Re-applied whenever the box's own selection drifts from it, so update the value from
     * `onSelectedChildrenChanged`, which reports native selection changes but not GTKX's own updates or children a
     * commit removes, to keep a new selection. Left alone while the prop is absent.
     */
    selectedIndex?: number | null | undefined;
} & ChildrenProps;

/** Props of a `Gtk.Calendar` element. */
type GtkCalendarProps = {
    /** Days of the shown month drawn as marked, cleared and re-marked whenever the list changes. */
    markedDays?: ArrayProp<number> | null | undefined;
};

/** Props of a `Gtk.LevelBar` element. */
type GtkLevelBarProps = {
    /**
     * Offsets that split the bar's range into differently styled intervals, added to the ones GTK gives every bar:
     * `low` at 0.25, `high` at 0.75 and `full` at 1. An entry with one of these names replaces GTK's value until the
     * entry is removed.
     */
    offsets?: ArrayProp<LevelBarOffset> | null | undefined;
};

/** Props of a `Gtk.SizeGroup` element. */
type GtkSizeGroupProps = {
    /** Widgets the group keeps at a common size. */
    widgets?: ArrayProp<Gtk.Widget> | null | undefined;
};

/** Props of a `Gtk.AboutDialog` element. */
type GtkAboutDialogProps = {
    /**
     * Extra sections appended to the dialog's credits. GTK offers no way to remove one, so the list
     * cannot change once it has been applied.
     */
    creditSections?: ArrayProp<CreditSection> | null | undefined;
};

/** Props of an `Adw.AboutDialog` element. Each additional list is fixed once it is applied nonempty. */
type AdwAboutDialogProps = {
    /**
     * Additional links below the website. Libadwaita cannot remove one, so once the list is applied nonempty, a
     * different list throws; give the dialog a new key to replace it.
     */
    links?: ArrayProp<AboutDialogLink> | null | undefined;
    /**
     * Additional credits sections. Libadwaita cannot remove one, so once the list is applied nonempty, a different
     * list throws; give the dialog a new key to replace it.
     */
    creditSections?: ArrayProp<AboutDialogSection> | null | undefined;
    /**
     * Acknowledgement sections. Libadwaita cannot remove one, so once the list is applied nonempty, a different list
     * throws; give the dialog a new key to replace it.
     */
    acknowledgementSections?: ArrayProp<AboutDialogSection> | null | undefined;
    /**
     * Copyright and license sections. Libadwaita cannot remove one, so once the list is applied nonempty, a different
     * list throws; give the dialog a new key to replace it.
     */
    legalSections?: ArrayProp<AboutDialogLegalSection> | null | undefined;
    /**
     * Related applications. Libadwaita cannot remove one, so once the list is applied nonempty, a different list
     * throws; give the dialog a new key to replace it.
     */
    otherApps?: ArrayProp<AboutDialogOtherApp> | null | undefined;
};

/** Props that the `Adw.TabBar` and `Adw.TabOverview` elements share. */
type AdwTabDropProps = {
    /**
     * Additional drop formats and actions, whose `actions` and `types` can follow React state; drops are reported to
     * `onExtraDragDrop`. Removing the prop disables the extra target.
     */
    extraDropTarget?: DropTargetSetup | null | undefined;
};

/** Props of an `Adw.Sidebar` element, whose `children` are its sections. */
type AdwSidebarProps = {
    /**
     * Content that can be dropped on the items, whose `actions` and `types` can follow React state. `onDrop` receives
     * each drop. `null`, or removing the prop, turns the drops off.
     *
     * @example
     * ```tsx
     * const messages = { actions: Gdk.DragAction.COPY, types: [GObject.TYPE_STRING] };
     *
     * <AdwSidebar
     *     dropTarget={isOnline ? messages : null}
     *     onDrop={(index, value) => moveMessage(value.getString(), folders[index])}
     * >
     *     <AdwSidebarSection>
     *         {folders.map((folder) => (
     *             <AdwSidebarItem key={folder.id} title={folder.name} />
     *         ))}
     *     </AdwSidebarSection>
     * </AdwSidebar>
     * ```
     */
    dropTarget?: DropTargetSetup | null | undefined;
} & ChildrenProps;

/** Props of a page owned by an `Adw.TabView`. */
type AdwTabPageProps = {
    /**
     * Whether its current owning view pins this page; removing the prop unpins it. Changing it moves the page as
     * libadwaita does: after the other pinned pages, or before the other unpinned ones. Keyed pages keep their JSX
     * order within each pin group.
     */
    pinned?: boolean | undefined;
    /**
     * Whether this page is its owning view's selected page. Turning it on, or adding the page with it on, selects the
     * page; turning it off or removing it leaves the selection as it is, since a view with pages always has one
     * selected. The view selects other pages itself, such as the one the user clicks in an `AdwTabBar`, so update the
     * value from `onNotifySelected`.
     *
     * @example
     * ```tsx
     * <AdwTabView>
     *     {documents.map((document) => (
     *         <AdwTabPage
     *             key={document.path}
     *             title={document.name}
     *             selected={document.path === activePath}
     *             onNotifySelected={(selected) => {
     *                 if (selected) setActivePath(document.path);
     *             }}
     *         >
     *             <Editor document={document} />
     *         </AdwTabPage>
     *     ))}
     * </AdwTabView>
     * ```
     */
    selected?: boolean | undefined;
} & ChildrenProps;

/** Props of an `Adw.Carousel` element. */
type AdwCarouselProps = {
    /**
     * Index of the page to show; a non-integer throws a `RangeError`. The carousel opens at it without a transition,
     * scrolls to each new value with one, and shows the page at the index again when its pages change. While no page
     * has that index, the carousel stays where it is, and the index applies once one does. When the user moves the
     * carousel to another page, it scrolls back unless you update the value from `onPageChanged`, which then reports
     * only the pages the user moves to, not the scrolls GTKX makes. Left alone while the prop is absent.
     *
     * @example
     * ```tsx
     * <AdwCarousel page={index} onPageChanged={setIndex}>
     *     {slides.map((slide) => (
     *         <GtkLabel key={slide.id} label={slide.title} hexpand />
     *     ))}
     * </AdwCarousel>
     * ```
     */
    page?: number | undefined;
} & ChildrenProps;

/** Props of a `Gtk.Application` element, whose `children` are the windows it owns and mount once it activates. */
type GtkApplicationProps = {
    /**
     * `Gio.Action` elements the application exposes as `app.<name>`. They mount when the application starts, which
     * only the primary instance does, and before `onActivate`, `onOpen` and `onCommandLine` run.
     */
    actions?: ActionMapProps["actions"];
    /**
     * Accelerators bound to the actions of the application and its windows, and to those in a window's own
     * `actionGroups`. They never run an action in the `actionGroups` of a widget inside the window, although a menu
     * shows the keys beside it. A window runs none of them for the keys pressed in an Adwaita dialog that is open
     * over it.
     *
     * An accelerator runs its action before the focused widget sees the key, so one on a key that text fields use, such
     * as Delete, takes the key from them. Bind such a key with a `GtkShortcutController` in the window's `controllers`,
     * which runs after the focused widget.
     */
    actionAccels?: ArrayProp<ActionAccel> | null | undefined;
    /**
     * Components that mount when the application starts, before it activates and its `children` mount, and stay until
     * it shuts down. Use it for work that starts without a window, such as answering D-Bus calls or ringing an alarm: an
     * application launched with `--gapplication-service`, as D-Bus activation does and an autostart entry can, starts
     * without activating. A second launch defers to the primary instance without starting, so it never mounts them.
     *
     * Render a window that this work opens here too, such as the folder that a D-Bus call asks a file manager to show:
     * among the `children`, it appears only once the application activates. When the work should open the windows in
     * `children`, call the application's `activate()`, which mounts them.
     *
     * The application still ends when it has no window and no hold. Call its `hold()` when the work starts and its
     * `release()` once when it ends.
     *
     * The application owns its ID on the bus before it starts. A D-Bus call that launches the application therefore
     * fails when it is for an object that these components export; later calls reach it. Export an object that has to
     * answer that call on `Gio.busGetSync(Gio.BusType.SESSION, null)`, from an effect of a component beside the
     * application element.
     *
     * @example
     * ```tsx
     * const BackgroundSync = () => {
     *     const application = useApplication();
     *
     *     useEffect(() => {
     *         application.hold();
     *         const timer = setInterval(syncNotes, 60_000);
     *
     *         return () => {
     *             clearInterval(timer);
     *             application.release();
     *         };
     *     }, [application]);
     *
     *     return null;
     * };
     *
     * <AdwApplication startupChildren={<BackgroundSync />}>
     *     <AdwApplicationWindow title="Notes" />
     * </AdwApplication>
     * ```
     */
    startupChildren?: SlotNode;
    /**
     * Command-line options the application parses, registered before it starts. GLib offers no way to
     * unregister one, so the list cannot change once it has been applied. GLib's
     * [`add_main_option_entries`](https://docs.gtk.org/gio/method.Application.add_main_option_entries.html) documents
     * the fields and when each handler sees them.
     */
    mainOptions?: ArrayProp<MainOption> | null | undefined;
    /** Arguments the application takes besides its options, such as `[FILE…]`, shown in the usage line of `--help`. */
    optionContextParameterString?: string | null | undefined;
    /** Text that `--help` shows above the list of options. */
    optionContextSummary?: string | null | undefined;
    /** Text that `--help` shows below the list of options. */
    optionContextDescription?: string | null | undefined;
} & ChildrenProps;

/** Props of a `Gtk.DropTarget` element. */
type GtkDropTargetProps = {
    /** GTypes or generated classes the target accepts a drop of. */
    types?: ArrayProp<GObject.Type | AnyClass<TypedClass> | TypedEnum> | BigUint64Array | null | undefined;
};

/** Draws the contents of an area, which is of the element's own type `Self` under `future.v3ExactPropTypes`. */
type DrawFunc<Self> = "v3ExactPropTypes" extends keyof FutureTypes
    ? (area: Self, cr: Parameters<Gtk.DrawingAreaDrawFunc>[1], width: number, height: number) => void
    : Gtk.DrawingAreaDrawFunc;

/** Props of a `Gtk.DrawingArea` element. */
type GtkDrawingAreaProps<Self = Gtk.DrawingArea> = {
    /** Callback that draws the area's contents; setting it queues a redraw. */
    drawFunc?: DrawFunc<Self> | null | undefined;
};

/** Props of a `Gtk.CustomFilter` element. */
type GtkCustomFilterProps = {
    /**
     * Returns whether an item passes the filter; without it, every item passes. Each new function filters the whole
     * model again, so an inline function does that on every render unless the React Compiler or `useCallback` keeps
     * its identity.
     */
    filterFunc?: Gtk.CustomFilterFunc | null | undefined;
};

/** Props of a `Gtk.CustomSorter` element. */
type GtkCustomSorterProps = {
    /**
     * Compares two items, returning a negative number when the first sorts before the second, a positive number when it
     * sorts after, and 0 when they are equal; without it, every item compares equal. Each new function sorts the whole
     * model again, so an inline function does that on every render unless the React Compiler or `useCallback` keeps
     * its identity.
     */
    sortFunc?: Parameters<Gtk.CustomSorter["setSortFunc"]>[0] | undefined;
};

/** Props of a `Gtk.MultiFilter` element, such as `Gtk.AnyFilter` or `Gtk.EveryFilter`. */
type GtkMultiFilterProps = {
    /** `Gtk.Filter` elements the filter combines. */
    children?: ReactNode;
};

/** Props of a `Gtk.MultiSorter` element. */
type GtkMultiSorterProps = {
    /** `Gtk.Sorter` elements applied in order, each one ordering the items that all earlier ones compare as equal. */
    children?: ReactNode;
};

/**
 * Props of a `Gtk.TreeListModel` element, which lists the items of a model and, below each expanded row, the children of
 * its item. `useTreeListModel` of `@gtkx/components` builds the same model from nested arrays.
 *
 * @example
 * ```tsx
 * const Folders = ({ folders }: { folders: Gio.ListModel }) => (
 *     <GtkListView
 *         factory={factory}
 *         model={
 *             <GtkNoSelection
 *                 model={
 *                     <GtkTreeListModel
 *                         model={folders}
 *                         createFunc={(item) => (item instanceof Folder ? item.children : null)}
 *                     />
 *                 }
 *             />
 *         }
 *     />
 * );
 * ```
 */
type GtkTreeListModelElementProps = {
    /**
     * Model with the items at the top of the tree. Without one, the tree is empty. Another model, or an element of
     * another type or with another `key`, builds a new tree with its rows collapsed, which the widget showing the
     * element switches to and the `ref` receives. A component passed here must render its model from the start and keep
     * it, because the tree does not follow a later one.
     */
    model?: NativeInstance<Gio.ListModel> | ReactElement | null | undefined;
    /**
     * Returns the model with the children of an item, or `null` for an item that can never have any. Without it, no row
     * can be expanded. A new function keeps the expanded rows and applies to those that expand later.
     */
    createFunc?: Gtk.TreeListModelCreateModelFunc | null | undefined;
};

/** Props of a `Gio.ListStore` element. */
type GListStoreProps = {
    /** Objects the store holds, in order. Each must be an instance of the store's `itemType`. */
    children?: ReactNode;
};

/**
 * Props of a `Gtk.DragSource` element. When the element unmounts during a drag, such as when the drop moves the dragged
 * item, its `onDragCancel` and `onDragEnd` still run when the drag ends.
 *
 * In a `GtkScrolledWindow`, a finger that moves at once scrolls, and a drag starts only after the finger has rested on
 * the widget for the time of a long press. For a drag handle that works at once, claim the touch with
 * `onBegin={(_sequence, source) => source.setState(Gtk.EventSequenceState.CLAIMED)}`.
 */
type GtkDragSourceProps = {
    /**
     * Icon shown under the pointer while a drag started from this source is in flight. GTK reads it as soon as
     * `onDragBegin` returns. To choose the icon in that handler, call `setIcon` on the source, or set the state that
     * holds it inside `flushSync`; otherwise it appears only in the next drag.
     */
    icon?: DragSourceIcon | null | undefined;
};

/** One button in an `Adw.AlertDialog`'s `responses` prop. */
type AlertDialogResponse = {
    /** Name the dialog reports on `onResponse` when this button is chosen. */
    id: string;
    /** Text shown on the button. */
    label: string;
    /** Styling the button is given, such as suggested or destructive; defaults to the plain appearance. */
    appearance?: Adw.ResponseAppearance;
    /** Whether the button can be activated; defaults to true. */
    isEnabled?: boolean;
};

/** Props of an `Adw.AlertDialog` element. */
type AdwAlertDialogProps = {
    /**
     * Buttons the dialog offers, added and removed as the list changes. A response closes a dialog that handles
     * `onResponse` or `onClosed`, even while the app still renders it, so an error shown in its `body` cannot keep it
     * open. To ask again, stop rendering the dialog from `onResponse` and render it again.
     */
    responses?: ArrayProp<AlertDialogResponse> | null | undefined;
    /**
     * Widget set as the dialog's extra child, shown below the `heading` and `body` and above the
     * response buttons, leaving the dialog's own chrome in place.
     */
    children?: ReactNode;
};

/**
 * Props of the rows that place prefix and suffix widgets: `Adw.ActionRow`, `Adw.EntryRow` and `Adw.ExpanderRow`. An
 * element that appears before others in `prefix` or `suffix` ends a press or a drag on them, because GTKX takes them out
 * of the row and adds them again; elements in a `GtkBox` in the slot keep the press.
 */
type AdwPrefixSuffixRowProps = {
    /**
     * Widgets added at the start of the row, before its title. An `Adw.ActionRow` or `Adw.EntryRow` shows them in the
     * reverse of the JSX order, with the first one next to the title.
     */
    prefix?: SlotNode | null | undefined;
    /**
     * Widgets added at the end of the row. An `Adw.ActionRow` or `Adw.EntryRow` adds its `children` as suffixes too,
     * so pass widgets whose relative order matters through only one of `children` and `suffix`. An `Adw.ExpanderRow`
     * shows them in the reverse of the JSX order, with the first one next to its arrow.
     */
    suffix?: SlotNode | null | undefined;
};

/**
 * Props of an `Adw.ExpanderRow` element. An element that appears before others in `prefix` or `suffix` ends a press or a
 * drag on them, because GTKX takes them out of the row and adds them again; elements in a `GtkBox` in the slot keep the
 * press.
 */
type AdwExpanderRowProps = {
    /** Widgets added to the area the row reveals when it expands. */
    children?: ReactNode;
} & AdwPrefixSuffixRowProps;

/**
 * Props of an `Adw.ToolbarView` element, whose `children` is the content the bars surround. An element that appears
 * before others in `top` or `bottom` ends a press or a drag on them, because GTKX takes them out of the view and adds
 * them again; elements in a `GtkBox` in the slot keep the press.
 */
type AdwToolbarViewProps = {
    /** Widgets stacked above the content. */
    top?: SlotNode | null | undefined;
    /** Widgets stacked below the content. */
    bottom?: SlotNode | null | undefined;
} & ChildrenProps;

/** Props of an element that hosts breakpoints, such as `Adw.Window` or `Adw.BreakpointBin`. */
type AdwBreakpointsProps = {
    /**
     * `Adw.Breakpoint` elements added to the `Adw.Window`, `Adw.ApplicationWindow`, `Adw.Dialog` or
     * `Adw.BreakpointBin`. One applies at a time: the last whose condition holds.
     */
    breakpoints?: SlotNode | null | undefined;
} & ChildrenProps;

/** Props of an `Adw.Dialog` element. */
type AdwDialogProps = {
    /**
     * Widget in the window that the dialog presents over; defaults to the nearest window element, also while it is
     * `null`. Name it for a dialog that is declared outside the window it concerns, such as one in a root of its own.
     * The dialog waits while the widget is in no window, and opens again over the new window when the widget moves to
     * another one. A hidden `Activity` around the element closes the dialog without calling `onClosed`, and its reveal
     * shows the same dialog again.
     *
     * @example
     * ```tsx
     * const host = new Adw.Bin();
     * tabView.append(host);
     * createRoot(host).render(<AdwAlertDialog parent={host} heading="Close Tab?" onResponse={closeTab} />);
     * ```
     */
    parent?: Gtk.Widget | null | undefined;
} & AdwBreakpointsProps;

/**
 * Props of an `Adw.NavigationPage` element.
 *
 * When the app stops rendering the visible page of an `AdwNavigationView`, the view goes back to the page below it, or to
 * the first page that is still rendered when there is none below. The content stays until the page has slid out. A page
 * below the visible one leaves the navigation stack at once. `onPopped` is not called for either.
 */
type AdwNavigationPageProps = {
    /**
     * Called when the user goes back from the page, or code pops it from the navigation view that holds it, such as
     * the one inside an `AdwPreferencesDialog`. Stop rendering the page from here if its element is what shows it, as
     * for a subpage of a preferences dialog. Unlike `onHidden`, it is not called for a page that another one covers.
     */
    onPopped?: ((self: Adw.NavigationPage) => void) | null | undefined;
} & ChildrenProps;

/** Props of an `Adw.ToastOverlay` element. */
type AdwToastOverlayProps = {
    /**
     * The content, and `AdwToast` elements. The overlay shows one toast at a time, and the others wait for it. A toast
     * follows its props while it is shown. Removing its element dismisses it without calling `onDismissed`, which
     * reports a toast that the user closed or whose time is up. Such a toast does not come back, so stop rendering its
     * element there.
     *
     * @example
     * ```tsx
     * <AdwToastOverlay>
     *     <NoteList onDelete={(note) => setDeleted([...deleted, note])} />
     *     {deleted.length > 0 && (
     *         <AdwToast
     *             title={`Deleted notes: ${deleted.length}`}
     *             buttonLabel="Undo"
     *             onButtonClicked={() => restore(deleted)}
     *             onDismissed={() => setDeleted([])}
     *         />
     *     )}
     * </AdwToastOverlay>
     * ```
     */
    children?: ReactNode;
};

/** Props of an `Adw.PreferencesDialog` or `Adw.PreferencesWindow` element. */
type AdwPreferencesDialogProps = {
    /**
     * The `AdwPreferencesPage` elements of the dialog, and an `AdwNavigationPage` for each open subpage. Subpages cover
     * the preferences and each other in JSX order for as long as they are rendered, so stop rendering one from its
     * `onPopped`. An `AdwToast` element shows a toast over the preferences, as it does in an `AdwToastOverlay`.
     *
     * @example
     * ```tsx
     * <AdwPreferencesDialog title="Board Settings" onClosed={onClose}>
     *     <MembersPage onOpen={setMember} />
     *     {member !== null && (
     *         <AdwNavigationPage title={member} onPopped={() => setMember(null)}>
     *             <AdwToolbarView top={<AdwHeaderBar />}>
     *                 <MemberDetails name={member} />
     *             </AdwToolbarView>
     *         </AdwNavigationPage>
     *     )}
     * </AdwPreferencesDialog>
     * ```
     */
    children?: ReactNode;
};

/** Props of an `Adw.MultiLayoutView` element. */
type AdwMultiLayoutViewProps = {
    /** `Adw.Layout` elements added to the view, each holding the content it lays out. */
    children?: ReactNode;
    /** @deprecated Since 2.14. Pass the layouts as `children`. It will be removed in 3.0. */
    layouts?: SlotNode | null | undefined;
    /**
     * Widget the view places in the `Adw.LayoutSlot` whose `id` is the prop name without its `Slot`
     * suffix, so `sidebarSlot` fills the slot with id `sidebar` in whichever layout is current.
     */
    [slot: `${string}Slot`]: SlotNode | null | undefined;
};

declare const constructOnlyProps: unique symbol;

export {
    type ConstructOnlyMetadata,
    type ConstructOnlyPropNames,
    type GeneratedElementProps,
    type constructOnlyProps,
    type WiderProp,
    type Style,
    type MenuItem,
    type VflConstraints,
    type ScaleMark,
    type LevelBarOffset,
    type CreditSection,
    type AboutDialogLink,
    type AboutDialogSection,
    type AboutDialogLegalSection,
    type AboutDialogOtherApp,
    type DropTargetSetup,
    type TabExtraDropTarget,
    type MainOption,
    type ActionAccel,
    type DragSourceIcon,
    type ChildrenProps,
    type GtkWidgetProps,
    type ActionGroupsByPrefix,
    type ActionGroupProps,
    type ActionMapProps,
    type MenuProps,
    type MenuItemProps,
    type CustomChildrenProps,
    type GtkWindowProps,
    type GtkMenuButtonProps,
    type GtkSearchBarProps,
    type AdwToggleGroupProps,
    type GtkShortcutControllerProps,
    type GtkEventControllerKeyProps,
    type GtkCallbackActionElementProps,
    type GtkCustomLayoutElementProps,
    type GtkShortcutTriggerElementProps,
    type GtkMediaFileElementProps,
    type GtkSvgElementProps,
    type GtkOverlayProps,
    type GtkOverlayLayoutChildProps,
    type OverlayChildPosition,
    type OverlaySize,
    type GtkTextViewProps,
    type GtkTextViewOverlayChildProps,
    type TextViewOverlayPosition,
    type GtkTextTagProps,
    type GtkTextBufferProps,
    type GtkSourceViewProps,
    type GtkSourceMarkAttributesProps,
    type GtkTextTagTableProps,
    type GtkTextChildAnchorProps,
    type GtkConstraintLayoutProps,
    type GtkHeaderBarProps,
    type GtkActionBarProps,
    type GtkNotebookProps,
    type GtkNotebookPageProps,
    type GtkScaleProps,
    type GtkListBoxProps,
    type GtkListBoxRowProps,
    type GtkFlowBoxProps,
    type GtkCalendarProps,
    type GtkLevelBarProps,
    type GtkSizeGroupProps,
    type GtkAboutDialogProps,
    type AdwAboutDialogProps,
    type AdwTabDropProps,
    type AdwSidebarProps,
    type AdwTabPageProps,
    type GtkApplicationProps,
    type GtkDropTargetProps,
    type GtkDrawingAreaProps,
    type GtkCustomFilterProps,
    type GtkCustomSorterProps,
    type GtkMultiFilterProps,
    type GtkMultiSorterProps,
    type GtkTreeListModelElementProps,
    type GListStoreProps,
    type GtkDragSourceProps,
    type AlertDialogResponse,
    type AdwAlertDialogProps,
    type AdwCarouselProps,
    type AdwPrefixSuffixRowProps,
    type AdwExpanderRowProps,
    type AdwToolbarViewProps,
    type AdwBreakpointsProps,
    type AdwDialogProps,
    type AdwNavigationPageProps,
    type AdwToastOverlayProps,
    type AdwPreferencesDialogProps,
    type AdwMultiLayoutViewProps,
};
