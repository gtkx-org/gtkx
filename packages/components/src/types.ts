import type * as Adw from "@gtkx/gi/adw";
import type { VariantInput, VariantValue } from "@gtkx/gi/glib";
import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { AdwComboRowProps, AdwToastProps } from "@gtkx/jsx/adw";
import type { GSimpleActionProps } from "@gtkx/jsx/gio";
import type {
    GtkColumnViewColumnProps,
    GtkColumnViewProps,
    GtkDropDownProps,
    GtkGridViewProps,
    GtkListViewProps,
    GtkPopoverMenuProps,
    GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import type { ArrayProp, FutureTypes } from "@gtkx/runtime";
import type { Primitive } from "@gtkx/utils";
import type { ReactNode, RefObject } from "react";

/**
 * A single item in a collection model, identified by a stable id and holding an
 * arbitrary value. Nested items form a tree. `I` narrows the id to the application's own union of ids, which
 * the selection and expansion props of the view rendering the items then share. Under `future.v3ExactItemIds`, those
 * props take no id outside that union.
 */
type ListItem<T = unknown, I extends string = string> = {
    /**
     * Stable identifier for the item in selection, in expansion and in {@link findPosition}, which look for it
     * in every section and tree branch. Keep it unique in the whole view, not only among its siblings: GTKX logs a
     * warning in development when two items of the view share an id, and counts nested items once their row expands.
     * A row keeps its component state, selection and keyboard focus while its id stays among the same siblings, also
     * when it moves, when the first item gets children or the last nested item goes, and when the view goes to another
     * parent. A view that hides keeps the state of its rows too. A row that scrolls away loses its component state once
     * GTK unbinds its item, so state that must last belongs outside the row. A reorder whose moves span more than 4,096
     * rows is applied in blocks of that many rows, and a row that moves out of its block remounts and loses its keyboard
     * focus. When the row that holds the focus leaves, as when its id changes, the focus moves to the row that takes its
     * place, and the view keeps its scroll position. An id repeated among siblings pairs rows by their order.
     */
    id: I;
    /** Payload passed to the cell renderer as `ListItemRenderArgs.item`. */
    value: T;
    /** Child items in an acyclic tree, read only as rows are drawn. */
    children?: ArrayProp<ListItem<T, I>> | undefined;
    /**
     * Whether the row can expand, so that it shows an expander before its children are loaded. Defaults to whether
     * `children` holds an item. A row that can expand and has no `children` expands to no rows, and
     * `onExpandedChange` reports it, so that the app can load the children and pass them in.
     */
    isExpandable?: boolean | undefined;
    /** Hides the tree expander arrow even when the item has children, through `hide-expander`. */
    shouldHideExpander?: boolean | undefined;
    /** Adds indentation matching the item's depth in the tree, through `indent-for-depth`. */
    shouldIndentForDepth?: boolean | undefined;
    /** Reserves indentation space for an expander icon, through `indent-for-icon`. */
    shouldIndentForIcon?: boolean | undefined;
};

/** A group of items rendered under a shared section header. */
type ListSection<S = unknown, T = unknown, I extends string = string> = {
    /** Stable identifier, unique among sections, used to track the section across updates. */
    id: string;
    /** Payload passed to the section header renderer as `ListSectionRenderArgs.section`. */
    value: S;
    /**
     * Items belonging to this section. A section without items shows no header, because a section of a GTK model holds
     * at least one item. To keep its header, give it an item that stands for none, such as "No cards".
     */
    data: ArrayProp<ListItem<T, I>>;
};

/** Arguments passed to a {@link ListItemRenderer} when rendering one cell. */
type ListItemRenderArgs<T> = {
    /** Value of the `ListItem` being rendered. */
    item: T;
    /**
     * Position of the item in the flattened item list, which excludes section headers and collapsed tree rows.
     * A drop-down popup filtered by `enableSearch` still passes this position, not the row's place in the results.
     */
    index: number;
    /** Depth of the item within a tree, starting at zero for top-level items. */
    depth?: number | undefined;
    /** Whether the item is currently expanded in a tree view. */
    isExpanded?: boolean | undefined;
};

/**
 * Properties applied to the row that shows one item: the Gtk.ListItem of a list or grid, or the
 * Gtk.ColumnViewRow of a table. Neither is a widget, so these are the only handles they offer; anything
 * omitted falls back to the row's own default, which leaves the accessibility strings unset rather than
 * setting them to an empty string. A {@link ListItemFactory} in a column of a `GtkColumnView` applies them to the
 * cell of that column instead, where `isActivatable` and `isSelectable` do nothing, since GTK activates and selects
 * the row.
 */
type ListRowProps = MisnamedRowProps & {
    /**
     * Name a screen reader announces for the row, through `accessible-label`. In a tree, the expander of the row has it
     * too, because the expander takes the focus. In a {@link GridView}, Orca reads the text of a cell instead when
     * `renderItem` returns a `GtkLabel`; return a `GtkBox` around the label to have this name read.
     */
    accessibleLabel?: string | undefined;
    /**
     * Longer description a screen reader announces for the row, through `accessible-description`. In a tree, the
     * expander of the row has it too, followed by the wording from `expanderDescriptions`.
     */
    accessibleDescription?: string | undefined;
    /**
     * CSS classes added to the row, or to the cell that a {@link ListItemFactory} renders in a column view. They stay
     * with the item when GTK shows it in another row.
     */
    cssClasses?: readonly string[] | undefined;
    /**
     * `Gtk.EventController` elements added to the row, or to the cell that a {@link ListItemFactory} renders in a column
     * view, such as a `GtkDropTarget` that takes a drop anywhere on the row. They belong to the item: when GTK shows
     * another item in the row, they unmount, and those of that item mount.
     */
    controllers?: GtkWidgetProps["controllers"];
    /** Whether activating the row emits the view's `activate` signal; rows are activatable by default. */
    isActivatable?: boolean | undefined;
    /**
     * Whether the row takes keyboard focus. Rows are focusable by default, except the rows of a tree, whose expander
     * takes the focus so that its keys expand and collapse the row. The cells that a {@link ListItemFactory} renders in a
     * column view are not focusable by default.
     */
    isFocusable?: boolean | undefined;
    /** Whether clicking or keying the row tries to select it; rows are selectable by default. */
    isSelectable?: boolean | undefined;
};

/** The GTK names of three row props, which `rowProps` ignores. Under `future.v3ExactPropTypes` they do not compile. */
type MisnamedRowProps = "v3ExactPropTypes" extends keyof FutureTypes
    ? { focusable?: never; activatable?: never; selectable?: never }
    : object;

/** Arguments passed to a {@link ListSectionRenderer} when rendering one section header. */
type ListSectionRenderArgs<S> = {
    /** Value of the `ListSection` whose header is being rendered. */
    section: S;
};

/**
 * Renders the contents of one cell of a collection view. Content that suspends leaves its cell empty until it
 * resolves; a `Suspense` boundary above the view does not show its fallback for it.
 */
type ListItemRenderer<T> = (args: ListItemRenderArgs<T>) => ReactNode;
/**
 * Renders the contents of one section header of a collection view. Content that suspends leaves its header empty
 * until it resolves; a `Suspense` boundary above the view does not show its fallback for it.
 */
type ListSectionRenderer<S> = (args: ListSectionRenderArgs<S>) => ReactNode;
/**
 * Returns the {@link ListRowProps} to apply to the row displaying one item. It runs when GTK binds the row to an item,
 * and again when that item changes, compared by identity, when the view receives a new function, and when an `index`
 * or `isExpanded` that it read changes. It can run more than once for a row, so it must be pure. A cell that renders
 * again from its own state or from a store it reads does not run it. When a row's props depend on data a cell loads,
 * put that data in the item, or read it in the component that renders the view, so that the view receives a new
 * function when the data changes.
 */
type ListRowPropsResolver<T> = (args: ListItemRenderArgs<T>) => ListRowProps;

/**
 * Size a collection view requests for each cell before its contents render.
 *
 * @deprecated Since 2.2, with both of its props. It will be removed in 3.0.
 */
type ItemSizeProps = {
    /**
     * Height in pixels every cell asks for until its contents render; unset lets each cell size itself.
     *
     * @deprecated Since 2.2. The estimate only sizes a cell's blank before its contents render, and a wrong one
     * makes the rows jump. Remove it; a row that needs a minimum height can render a widget with `heightRequest`.
     * It will be removed in 3.0.
     */
    estimatedItemHeight?: number | undefined;
    /**
     * Width in pixels every cell asks for until its contents render; unset lets each cell size itself.
     *
     * @deprecated Since 2.2. The estimate only sizes a cell's blank before its contents render, and a wrong one
     * can change how many columns a grid lays out. Remove it; a cell that needs a minimum width can render a widget
     * with `widthRequest`. It will be removed in 3.0.
     */
    estimatedItemWidth?: number | undefined;
};

type ListItemFactoryProps<T extends GObject.Object> = ItemSizeProps & {
    /**
     * The class every item of the model is an instance of, which types `item` in `renderItem` and `rowProps`; over a
     * `Gtk.TreeListModel` the item is the `Gtk.TreeListRow`. Naming the class as a value also keeps it in a production
     * build, which drops a class that only a type names. A cell whose item is not an instance of the class throws a
     * `TypeError`.
     */
    itemClass?: (abstract new (...args: never[]) => T) | undefined;
    renderItem: ListItemRenderer<T>;
    /**
     * Resolves the props of the row that shows one model object, such as its screen-reader label. In a list view, a
     * screen reader names a row only from these props, not from the content `renderItem` draws in it; grid and column
     * view cells without a label take their name from that content.
     */
    rowProps?: ListRowPropsResolver<T> | null | undefined;
    /**
     * Keeps a cell's content and its state with the GTK list item, so that a list item bound to another object renders
     * its content again in place. By default the content is keyed by its object, and a list item bound to another
     * object mounts new content with new widgets, which costs more when the view scrolls or its model is sorted often.
     */
    shouldRecycle?: boolean | undefined;
};

/** Key of one item: the same for the item on every render, and unique within its array. */
type ItemKey = string | number;

/** Options of {@link useListModel}. */
type ListModelOptions<T> = {
    /** Returns the key of an item. The model reads it from the latest render each time the array changes. */
    key: (item: T, index: number) => ItemKey;
};

/** Arguments of the function that renders one cell of {@link useItemFactory}. */
type ItemFactoryRenderArgs<T> = {
    /**
     * The bound item: the `value` of an {@link ItemObject} for a model from {@link useListModel}, and the model's own
     * object otherwise. The item of a tree row is unwrapped from its `Gtk.TreeListRow`.
     */
    item: T;
    /**
     * The `Gtk.ListItem` that holds the cell. A column view cell is a `Gtk.ColumnViewCell`, which is one too. The cell
     * renders again with another list item when GTK shows its item through that one, as after its view was hidden. To
     * name the row of a list view for screen readers, call `listItem.setAccessibleLabel` in a layout effect.
     */
    listItem: Gtk.ListItem;
    /** The `Gtk.TreeListRow` of the item when the model is a `Gtk.TreeListModel`, for `GtkTreeExpander`; otherwise `null`. */
    row: Gtk.TreeListRow | null;
    /**
     * The position of the list item, which reads `listItem.position`. Reading it renders the cell again when its row
     * moves; a cell that never reads it does not render when rows are added or removed before it. Read the list item's
     * other properties, such as `selected`, with `useProperty(listItem, …)`.
     */
    readonly position: number;
};

/** Options of {@link useItemFactory}. */
type ItemFactoryOptions<T = unknown> = {
    /**
     * The class every item is an instance of, which types `item` in the render function. Naming the class as a value
     * also keeps it in a production build, which drops a class that only a type names. Leave it out for a model from
     * {@link useListModel}, whose items are JavaScript values. A cell whose item is not an instance of the class throws
     * a `TypeError`.
     */
    itemClass?: (abstract new (...args: never[]) => T) | undefined;
    /**
     * Keeps a cell's content and its state with the GTK list item, so that a list item bound to another item renders
     * its content again in place. By default the content is keyed by its item, and a list item bound to another item
     * mounts new content with new widgets, which costs more when the view scrolls or its model is sorted often.
     */
    shouldRecycle?: boolean | undefined;
};

/** Arguments of the function that renders one section header of {@link useHeaderFactory}. */
type HeaderFactoryRenderArgs<T, S> = {
    /** The first item of the section, unwrapped as {@link ItemFactoryRenderArgs.item} is. */
    item: T;
    /** The section, for a model from {@link useFlattenListModel}; `undefined` for any other `Gtk.SectionModel`. */
    section: S | undefined;
    /**
     * The `Gtk.ListHeader` that holds the header. Read its `start`, `end` and `nItems` with
     * `useProperty(listHeader, …)`.
     */
    listHeader: Gtk.ListHeader;
};

/** Options of {@link useTreeListModel}. */
type TreeListModelOptions<T> = {
    /** Returns the key of an item, unique among its siblings. The model reads it from the latest render. */
    key: (item: T, index: number) => ItemKey;
    /**
     * Returns the children of an item: `null` or `undefined` for a leaf, and an array, empty or not, for a row that
     * can expand. A row whose children are still loading can return an empty array, so that it shows an expander.
     */
    getChildren: (item: T) => readonly T[] | null | undefined;
    /** Expands every new row, as `Gtk.TreeListModel:autoexpand` does. Defaults to `false`. */
    autoexpand?: boolean | undefined;
};

/** Options of {@link useFlattenListModel}. */
type FlattenListModelOptions<S, T> = {
    /** Returns the key of a section. The model reads it from the latest render each time the array changes. */
    key: (section: S, index: number) => ItemKey;
    /** Returns the items of a section. The model reads them when the section is new or no longer the same object. */
    getItems: (section: S) => readonly T[];
    /** Returns the key of an item, unique within its section. */
    itemKey: (item: T, index: number) => ItemKey;
};

/** Per-row properties shared by the collection views. */
type RowPropsProps<T> = {
    /**
     * Resolves the props of the row that shows one item, such as its screen-reader label. In a {@link ListView}, a
     * screen reader names a row only from these props, not from the content `renderItem` draws in it; a
     * {@link GridView} cell or {@link ColumnView} row without a label takes its name from that content.
     */
    rowProps?: ListRowPropsResolver<T> | null | undefined;
};

/** Cell recycling shared by {@link ListView}, {@link GridView} and {@link ColumnView}. */
type RecyclingProps = {
    /**
     * Keeps a cell's content and its state with the GTK list item, so that a list item bound to another item renders
     * its content again in place, without creating new widgets. State that belongs to the item must then be kept outside
     * the cell. By default the content is keyed by its item's id, and a list item bound to another item mounts new
     * content with new widgets, which costs more when the view scrolls or its items are sorted often. In a
     * {@link ColumnView} it applies to every column.
     */
    shouldRecycle?: boolean | undefined;
};

/** Where `scrollToItem` shows the row of an item in the viewport of its view. */
type ScrollAlignment = "start" | "center" | "end" | "nearest";

/** The options of `scrollToItem`. */
type ScrollToItemOptions = {
    /**
     * Where to show the row: at the top, in the middle or at the bottom of the viewport, or with `"nearest"`, the
     * default, wherever the least scrolling brings it, as GTK's own `scrollTo` does. In a horizontal view, `"start"` is
     * the side that the text direction starts from. A row too near an edge of the items to get there stops as close as
     * the view can scroll. With `"start"`, the header of a section counts as part of its first row, so scrolling to the
     * first item of a section shows the header at the top.
     */
    align?: ScrollAlignment | undefined;
    /**
     * How far to scroll on from the place that `align` gives, in pixels. With `align: "start"`, this much of the row is
     * above the viewport, as in the place that {@link findFirstViewableItem} returns. A negative offset leaves room
     * above the row. Defaults to `0`.
     */
    offset?: number | undefined;
    /**
     * Lets the user see the rows pass by on the way. The row still ends exactly in its place when the rows have
     * different heights or the items change while it runs. The animation stops when the user scrolls, and the view jumps
     * to the row when animations are turned off in the system's settings. Defaults to `false`.
     */
    isAnimated?: boolean | undefined;
};

/** The options of `scrollToItem` for a {@link ColumnView}. */
type ColumnScrollToItemOptions = ScrollToItemOptions & {
    /**
     * Id of the column whose cell in the row takes the keyboard focus, such as the cell that a closed editor belongs to.
     * The view also scrolls sideways to that column. The row takes the focus instead when the cells of the column cannot,
     * as without `isFocusable`. By default, the focus stays where it is.
     */
    focusColumn?: string | undefined;
};

/** A cell of a {@link ColumnView}, as `onFocusedCellChanged` reports it. */
type FocusedCell<I extends string = string> = {
    /** The id of the row's item. */
    itemId: I;
    /** The id of the cell's column. */
    columnId: string;
};

/** A place in a list view, which `findFirstViewableItem` returns and `scrollToItem` goes back to. */
type ItemPlace = {
    /** The id of the first item on screen. */
    id: string;
    /**
     * How far the item's row is scrolled past the top of the viewport, in pixels, or past the start of a horizontal
     * view. The first row of a section counts from the top of its header. It is negative for a row below the top.
     */
    offset: number;
};

/** Following the end of the items, shared by {@link ListView}, {@link GridView} and {@link ColumnView}. */
type StickToEndProps = {
    /**
     * Keeps the view at its end while items arrive, as a chat or a log does, through {@link useStickToEnd}: the view
     * starts at its end, stops following once the user or the app scrolls away from it, and follows again when the user
     * scrolls back to it or presses End. A view that is elsewhere when this turns on stays there. The view must sit in
     * a `GtkScrolledWindow`.
     */
    shouldStickToEnd?: boolean | undefined;
};

/** Following the start of the items, shared by {@link ListView}, {@link GridView} and {@link ColumnView}. */
type StickToStartProps = {
    /**
     * Keeps the view at its start while items arrive or move above its first row, as a newest-first feed or a sorted
     * table does. GTK otherwise keeps the rows it shows in place. The view stops following once the user or the app
     * scrolls away from its start, and follows again when the user scrolls back to it or presses Home. A view that is
     * elsewhere when this turns on stays there. A view that `shouldStickToEnd` keeps at its end ignores it. The view
     * must sit in a `GtkScrolledWindow`.
     */
    shouldStickToStart?: boolean | undefined;
};

/** Whether a view follows the edge it is kept at, shared by {@link ListView}, {@link GridView} and {@link ColumnView}. */
type FollowingProps = {
    /**
     * Called with `true` when the view starts to follow the edge that `shouldStickToEnd` or `shouldStickToStart` keeps
     * it at, as it does when it opens there, and with `false` when it stops, such as to show a button that goes back to
     * the newest item. State that keeps the value should start as `false`. A change made by scrolling is reported once
     * GTK has painted the frame that shows it. {@link useStickToEnd} returns the same value for a native view.
     */
    onFollowingChanged?: ((isFollowing: boolean) => void) | null | undefined;
};

/**
 * The approach of the ends of the items, for loading more of them page by page, shared by {@link ListView},
 * {@link GridView} and {@link ColumnView}. The view must sit in a `GtkScrolledWindow`.
 */
type EdgeReachedProps = {
    /**
     * Called when the view comes within `onEndReachedThreshold` of the end of its items, such as to load the next page.
     * It is called once, also when the view opens there because its rows do not fill it, and again when items arrive or
     * leave while the end is still that near, or when the user scrolls away and back. It can therefore be called while
     * a page is still loading. A view without items does not call it.
     */
    onEndReached?: (() => void) | null | undefined;
    /**
     * How near the end `onEndReached` is called, in heights of the viewport, or in widths of it in a horizontal view:
     * `0.5` is half a viewport before the end. Defaults to `2`.
     */
    onEndReachedThreshold?: number | undefined;
    /**
     * Called when the view comes within `onStartReachedThreshold` of the start of its items, as `onEndReached` is at
     * their end, such as to load the older messages of a chat. A view that opens at its start calls it at once.
     */
    onStartReached?: (() => void) | null | undefined;
    /** How near the start `onStartReached` is called, in the unit of `onEndReachedThreshold`. Defaults to `2`. */
    onStartReachedThreshold?: number | undefined;
};

/** The items on screen, shared by {@link ListView}, {@link GridView} and {@link ColumnView}. */
type ViewableItemsProps<I extends string = string> = {
    /**
     * Called with the ids of the items that are at least partly on screen, in order, when the view first shows items
     * and each time scrolling, resizing or a change of the items alters them. It runs once GTK has painted the frame
     * that shows them. A hidden view reports nothing until it shows again. The view must sit in a `GtkScrolledWindow`.
     */
    onViewableItemsChanged?: ((ids: I[]) => void) | null | undefined;
};

/** The context menu of the rows, shared by {@link ListView}, {@link GridView} and {@link ColumnView}. */
type RowMenuProps<I extends string = string> = {
    /**
     * The menu that a right-click or a long press on a row opens at the pointer, and that the Menu key and
     * Shift+F10 open under the row that holds the keyboard focus. The rows share one menu, which `onSetupRowMenu` can
     * fit to the row.
     *
     * A widget in a row that has a context menu of its own, such as a selectable label, an entry or a text view, keeps
     * it, and `rowMenu` does not open on that widget. Add the row's actions to its `extraMenu`, with the id of the item
     * as their target.
     */
    rowMenu?: GtkPopoverMenuProps["menuModel"];
    /**
     * Widgets shown in `rowMenu`, keyed by the `custom` attribute of the item each one replaces, as in
     * `customChildren` of a `GtkPopoverMenu`. The rows share them, so render them for the row that `onSetupRowMenu`
     * reported.
     */
    rowMenuCustomChildren?: GtkPopoverMenuProps["customChildren"];
    /**
     * Called with the id of the row's item each time `rowMenu` is about to open, such as to select the item that the
     * menu's actions work on: opening the menu does not select it. The menu opens once React has rendered the state set
     * here.
     */
    onSetupRowMenu?: ((id: I) => void) | null | undefined;
};

/** The flat-collection hint shared by {@link ListView} and {@link ColumnView}. */
type FlatnessProps = {
    /**
     * Declares every item a leaf, so the view skips tree discovery when synchronising a large collection
     * instead of scanning each item for `children`. Must not be set when any item has children: those
     * items would render as plain rows that never expand.
     */
    isFlat?: boolean | undefined;
};

/** The id of an item that a prop names: under `future.v3ExactItemIds`, TypeScript infers `I` from the items alone. */
type ItemId<I extends string> = "v3ExactItemIds" extends keyof FutureTypes ? NoInfer<I> : I;

/** Selection shared by the multi-item collection views. */
type SelectionProps<I extends string = string> = {
    /**
     * Ids of the items to keep selected, and `onSelectionChanged` is how a user's selection is adopted into it.
     * With `future.v3ControlledRestore`, render the new ids while that handler runs: the view goes back to the ids it is
     * given as soon as the handler returns, so ids rendered later, such as inside `startTransition` or after an `await`,
     * show once they commit, and the arrow keys move past a row whose selection the app refuses.
     * Omitting `selectedIds` keeps nothing selected, unless `defaultSelectedIds` is given or
     * `future.v3ControlledRestore` is set: then the selection is left to the user.
     */
    selectedIds?: readonly ItemId<I>[] | null | undefined;
    /**
     * Ids of the items selected when the view mounts, with the selection left to the user afterwards, with or without
     * `future.v3ControlledRestore`. Later changes to it are ignored, and a new `key` starts over. `selectedIds` takes
     * precedence when both are given.
     */
    defaultSelectedIds?: readonly ItemId<I>[] | undefined;
    /**
     * Called with one id per selected row when the user or the widget changes the selection, or when an item
     * `selectedIds` names is not in the collection or is inside a collapsed row. When a row collapses, GTK deselects
     * the rows inside it, and this reports the selection that is left. Any other `selectedIds` change is not reported
     * back, and an empty collection, still loading or filtered to nothing, reports nothing. Before an arrow key leaves
     * an unselected row, GTK tries to select that row, so a row the app refused is reported again.
     */
    onSelectionChanged?: ((ids: I[]) => void) | null | undefined;
    /**
     * How much the user may select, one item at a time unless `MULTIPLE` or `NONE` is given. Without `selectedIds`,
     * `defaultSelectedIds`, `onSelectionChanged` and `future.v3ControlledRestore`, the view selects nothing in any mode.
     * A change keeps the view's scroll position and focused row, and as much of the selection as the new mode allows:
     * the first selected row under `SINGLE` or `BROWSE` and none under `NONE`, reported through `onSelectionChanged`.
     */
    selectionMode?: Gtk.SelectionMode | null | undefined;
};

/**
 * Wording a screen reader announces for the control that expands and collapses a row. That control is named after the
 * row's own content, or by the `accessibleLabel` that `rowProps` returns, and GTK reports whether it is expanded, but
 * says nothing about what activating it does, so these strings supply that and belong in the application's own
 * language.
 */
type ExpanderDescriptions = {
    /** Announced while the row is collapsed, such as "Expand". */
    expand: string;
    /** Announced while the row is expanded, such as "Collapse". */
    collapse: string;
};

/** Expansion for the views that turn nested `ListItem.children` into a tree. */
type ExpansionProps<I extends string = string> = {
    /**
     * Ids of the items to keep expanded, and `onExpandedChange` is how a user's expansion is adopted into it. Omitting
     * it keeps every row collapsed, unless `defaultExpandedIds` is given or `future.v3ControlledRestore` is set: then
     * the expansion is left to the user. When a collapse hides the row that holds the focus, the focus moves to the row
     * that follows the collapsed rows, or to the last row when none follows.
     *
     * Under `future.v3KeptExpandedIds` the ids of rows that do not show, because a collapsed row hides them or they
     * have not loaded yet, stay among the ids, and those rows expand once they show.
     */
    expandedIds?: readonly ItemId<I>[] | null | undefined;
    /**
     * Ids of the items expanded when the view mounts, with the expansion left to the user afterwards, with or without
     * `future.v3ControlledRestore`. Later changes to it are ignored, and a new `key` starts over. `expandedIds` takes
     * precedence when both are given.
     */
    defaultExpandedIds?: readonly ItemId<I>[] | undefined;
    /**
     * Called with one id per expanded row, in visible order, when the user or the widget changes expansion, or when
     * `expandedIds` lists a row that does not show expanded, because it cannot expand, a collapsed row hides it, or it
     * has not loaded yet. Any other `expandedIds` change is not reported back, and neither is one that leaves the same
     * rows expanded.
     *
     * Under `future.v3KeptExpandedIds` it is called only when a row expands or collapses, with the ids so far plus or
     * minus the id of that row. The ids of removed items stay among them until you leave them out.
     */
    onExpandedChange?: ((ids: I[]) => void) | null | undefined;
    /**
     * Wording announced for the expander of every row that can expand, describing what activating it does.
     * Omitting it leaves those expanders described only by the row they contain, and it never describes rows that
     * cannot expand or that hide their expander.
     */
    expanderDescriptions?: ExpanderDescriptions | null | undefined;
};

/** Controlled sorting for the views whose headers can sort the collection. */
type SortProps = {
    /** Id of the column the view is sorted by, making sorting controlled. */
    sortColumn?: string | null | undefined;
    /** Direction `sortColumn` is sorted in, defaulting to ascending. */
    sortOrder?: Gtk.SortType | null | undefined;
    /** Called when the user sorts from a header, with the primary column's id, or null, and its order. */
    onSortChanged?: ((column: string | null, order: Gtk.SortType) => void) | null | undefined;
};

/** The order of the columns that the user can drag. */
type ColumnOrderProps = {
    /**
     * Called once with the ids of all columns in their new order when the user drags a header to another place. With this
     * handler, the view follows `columns`: render them in the new order to keep it, or the view puts the column back.
     * Without it, a column stays where the user drags it, and `columns` no longer matches the view.
     *
     * Set `reorderable` to `false` to keep the user from dragging the headers. On the system's GTK 4.22, dragging a
     * header moves no column. It does with Glitter.
     */
    onColumnOrderChanged?: ((columnIds: string[]) => void) | null | undefined;
};

/** The cell that has the keyboard focus. */
type FocusedCellProps<I extends string = string> = {
    /**
     * Called when another cell gets the keyboard focus, or a widget inside another cell does, such as with the cell that
     * F2 should edit. Called with `null` once no cell has it: the focus is then on a row, on a header, in a menu or
     * outside the view. The arrow keys reach the cells of the columns that set `isFocusable`. To move the focus to a
     * cell, pass its column to {@link scrollToItem} as `focusColumn`.
     */
    onFocusedCellChanged?: ((cell: FocusedCell<I> | null) => void) | null | undefined;
};

/** The data of a collection view given as a plain item list. */
type ItemsSourceProps<T, I extends string = string> = {
    /** Items to render, nesting through `ListItem.children` for a tree. */
    items?: readonly ListItem<T, I>[] | undefined;
} & Partial<Record<"sections", undefined>> &
    Partial<Record<"renderHeader", null | undefined>>;

/** The data of a collection view grouped into sections. */
type SectionsSourceProps<T, S, I extends string = string> = {
    /** Items grouped under section headers. */
    sections: readonly ListSection<S, T, I>[];
    /** Renders the header shown above each section that has items. */
    renderHeader?: ListSectionRenderer<S> | null | undefined;
} & Partial<Record<"items", undefined>>;

/** The data a collection view renders, either as a plain item list or grouped into sections. */
type SourceProps<T, S, I extends string = string> = ItemsSourceProps<T, I> | SectionsSourceProps<T, S, I>;

/** One column of a {@link ColumnView}, pairing Gtk.ColumnViewColumn props with a cell renderer. */
type ColumnViewColumn<T = unknown> = Omit<
    GtkColumnViewColumnProps,
    "factory" | "sorter" | "id" | "title" | "headerMenu"
> & {
    /** Stable identifier, also used to address the column through sorting props. */
    id: string;
    /** Text shown in the column header. */
    title: string;
    /** Renders the contents of this column's cell for one item. */
    renderCell: ListItemRenderer<T>;
    /**
     * Makes the column header clickable, reporting the choice through `onSortChanged`. Under
     * `future.v3FocusableColumnHeaders`, Enter and Space sort from the header too.
     */
    isSortable?: boolean | undefined;
    /**
     * Lets the cells of this column take the keyboard focus: Left and Right then move it from cell to cell, and Up and
     * Down keep the column. Enter still activates the row, and Space selects it. In a tree, a focusable cell in the
     * expander's column takes the focus before the expander, whose keys expand and collapse the row: leave that column
     * unfocusable to keep them.
     */
    isFocusable?: boolean | undefined;
    /**
     * Draws the tree expander and depth indentation in this column, such as the subject column of a message list
     * whose status icons come first. Without a visible column marked this way, the first visible column draws them.
     * The other columns are not indented, so their content lines up at every depth.
     */
    hasExpander?: boolean | undefined;
    /**
     * The menu that a right-click on the column's header opens: a `GMenu` element, or a menu model that the app has. A
     * node that renders nothing leaves the header without a menu. Under `future.v3FocusableColumnHeaders`, the Menu key
     * and Shift+F10 also open it from the header.
     */
    headerMenu?: ReactNode | GtkColumnViewColumnProps["headerMenu"];
    /**
     * Widgets shown in `headerMenu`, keyed by the `custom` attribute of the item each one replaces, as in
     * `customChildren` of a `GtkPopoverMenu`, such as a filter for the values of the column. Widgets in the menu that
     * GTK opens for a header cannot take the keyboard focus, so with this prop GTKX opens the menu instead, and the
     * `headerMenu` property of the `Gtk.ColumnViewColumn` stays `null`.
     */
    headerMenuCustomChildren?: GtkPopoverMenuProps["customChildren"];
};

/** The declarative collection props {@link ColumnView} adds on top of Gtk.ColumnView's own. */
type ColumnViewOwnProps<T, S, I extends string = string> = SelectionProps<I> &
    ExpansionProps<I> &
    SortProps &
    ColumnOrderProps &
    FocusedCellProps<I> &
    SourceProps<T, S, I> &
    FlatnessProps &
    RowPropsProps<T> &
    RecyclingProps &
    StickToEndProps &
    StickToStartProps &
    FollowingProps &
    EdgeReachedProps &
    ViewableItemsProps<I> &
    RowMenuProps<I> &
    Omit<ItemSizeProps, "estimatedItemWidth"> & {
        /** Columns to render, in order; each has its own cell renderer. */
        columns: readonly ColumnViewColumn<T>[];
        /**
         * Keeps the column headers of this view out of the keyboard focus. Up on the first row then stays on the row, Tab
         * goes to the rows, and only a pointer sorts by a column or opens its `headerMenu`. By default, a header that can
         * sort or has a menu takes the focus under `future.v3FocusableColumnHeaders`. Without that flag no header takes
         * it, and this prop changes nothing.
         *
         * Since 2.19.
         */
        hasUnfocusableHeaders?: boolean | undefined;
    };

/**
 * Native `Gtk.ColumnView` props with declarative columns and collections, controlled selection, expansion, and sorting.
 */
type ColumnViewProps<T = unknown, S = unknown, I extends string = string> = Omit<
    GtkColumnViewProps,
    "children" | "columns" | "model" | "headerFactory" | "rowFactory" | keyof ColumnViewOwnProps<T, S, I>
> &
    ColumnViewOwnProps<T, S, I>;

/** The declarative collection props {@link DropDown} and `ComboRow` add on top of their widget's own. */
type DropDownOwnProps<T, S, I extends string = string> = SourceProps<T, S, I> & {
    /**
     * Id of the currently selected item, making the selection controlled. With `undefined`, the widget shows its first
     * item as chosen, because GTK always selects an item of a drop-down that has any, and `onSelectionChanged` reports
     * neither that item nor the user choosing it. For a choice that the user has yet to make, start the items with one
     * that stands for none, and pass its id.
     */
    selectedId?: ItemId<I> | undefined;
    /**
     * Called with the selected id when the user or the widget changes the selection, or when `selectedId` is the id of an
     * item that is not in the collection. The widget then shows another item, and this reports the id of that one.
     * Called with `null` when the collection becomes empty. Any other `selectedId` change is not reported back, and a
     * collection that is still empty reports nothing.
     */
    onSelectionChanged?: ((id: I | null) => void) | null | undefined;
    /**
     * Returns the text of an item. The search of the popup matches it, a `ComboRow` with `useSubtitle` shows it as its
     * subtitle, and without `renderItem` a label displays it. Defaults to the text of a primitive value, and to an
     * empty string for any other value. An `expression` replaces it in the search and in the subtitle.
     */
    itemText?: ((item: T) => string) | null | undefined;
    /**
     * Renders the collapsed display and, unless overridden, the popup rows. Non-primitive values require it or
     * `itemText`. Without it, a label displays the text of the item, which is empty for `null` and `undefined`.
     */
    renderItem?: ListItemRenderer<T> | null | undefined;
    /**
     * Renderer for items in the popup list, falling back to `renderItem` when omitted. The rows of the popup mount when
     * it first opens, and stay mounted while it is closed again.
     */
    renderListItem?: ListItemRenderer<T> | null | undefined;
};

/** The props of a drop-down or a similar widget, with its model and factories swapped for the declarative collection props. */
type DropDownWidgetProps<Widget, T, S, I extends string = string> = Omit<
    Widget,
    "model" | "factory" | "listFactory" | "headerFactory" | "defaultSelected" | keyof DropDownOwnProps<T, S, I>
> &
    DropDownOwnProps<T, S, I> &
    (
        | SourceProps<T & Primitive, S, I>
        | Record<"renderItem", ListItemRenderer<T>>
        | Record<"itemText", (item: T) => string>
    );

/**
 * Native `Gtk.DropDown` props with declarative collections, controlled selection, and display/popup renderers.
 */
type DropDownProps<T = unknown, S = unknown, I extends string = string> = DropDownWidgetProps<
    GtkDropDownProps,
    T,
    S,
    I
>;

/** The declarative collection props {@link GridView} adds on top of Gtk.GridView's own. */
type GridViewOwnProps<T, I extends string = string> = ItemSizeProps &
    SelectionProps<I> &
    RowPropsProps<T> &
    RecyclingProps &
    StickToEndProps &
    StickToStartProps &
    FollowingProps &
    EdgeReachedProps &
    ViewableItemsProps<I> &
    RowMenuProps<I> & {
        /** Items to render as cells; a grid is always flat, so `ListItem.children` is ignored. */
        items?: readonly ListItem<T, I>[] | undefined;
        /** Renders the contents of one cell. */
        renderItem: ListItemRenderer<T>;
    };

/**
 * Native `Gtk.GridView` props with declarative cells and controlled selection.
 */
type GridViewProps<T = unknown, I extends string = string> = Omit<
    GtkGridViewProps,
    "model" | "factory" | keyof GridViewOwnProps<T, I>
> &
    GridViewOwnProps<T, I>;

/** The declarative collection props {@link ListView} adds on top of Gtk.ListView's own. */
type ListViewOwnProps<T, S, I extends string = string> = ItemSizeProps &
    SelectionProps<I> &
    ExpansionProps<I> &
    SourceProps<T, S, I> &
    FlatnessProps &
    RowPropsProps<T> &
    RecyclingProps &
    StickToEndProps &
    StickToStartProps &
    FollowingProps &
    EdgeReachedProps &
    ViewableItemsProps<I> &
    RowMenuProps<I> & {
        /** Renders the contents of one row. */
        renderItem: ListItemRenderer<T>;
    };

/**
 * Native `Gtk.ListView` props with declarative rows and sections, and controlled selection and expansion.
 */
type ListViewProps<T = unknown, S = unknown, I extends string = string> = Omit<
    GtkListViewProps,
    "model" | "factory" | "headerFactory" | keyof ListViewOwnProps<T, S, I>
> &
    ListViewOwnProps<T, S, I>;

/**
 * Native `Adw.ComboRow` props with declarative collections, controlled selection, and display/popup renderers.
 */
type ComboRowProps<T = unknown, S = unknown, I extends string = string> = DropDownWidgetProps<
    AdwComboRowProps,
    T,
    S,
    I
>;

/**
 * Describes a toast raised through {@link useToast}: the construct-time properties of an
 * `Adw.Toast` plus its `button-clicked` and `dismissed` handlers. The title is Pango markup unless `useMarkup` is
 * `false`; pass `false` for a title that displays literally, such as user text.
 */
type ToastOptions = Adw.ToastConstructorProps & Pick<AdwToastProps, "onButtonClicked" | "onDismissed">;

/** Imperative controls for toasts, returned by {@link useToast}. */
type ToastController = {
    /**
     * Builds a toast, shows it through the overlay, and returns it. Call it from an event handler or `useEffect`.
     *
     * While no {@link ToastOverlay} is mounted under the provider, before it mounts or after it unmounts, it returns
     * the toast without showing it, the toast's `onButtonClicked` and `onDismissed` never run, and GTKX logs a
     * warning in development; under `future.v3ToastShowErrors` it throws instead, as it will in GTKX 3. Once the
     * provider itself has unmounted, such as after its window closes, it returns the toast without showing it and
     * neither warns nor throws.
     *
     * @throws Under `future.v3ToastShowErrors`, when the provider is mounted and no {@link ToastOverlay} is mounted
     * under it.
     */
    show: (options?: ToastOptions) => Adw.Toast;
    /** Dismisses the shown toast and every queued one. */
    dismissAll: () => void;
};

/** Props for {@link ToastProvider}. */
type ToastProviderProps = {
    /**
     * Ref also given to the `AdwToastOverlay` the toasts appear over, used while no {@link ToastOverlay} is
     * rendered.
     *
     * @deprecated Since 2.1. Render {@link ToastOverlay} in place of `AdwToastOverlay` and pass no ref. It will be
     * removed in 3.0.
     */
    overlayRef?: RefObject<Adw.ToastOverlay | null> | undefined;
    /** Subtree whose `useToast` calls target the overlay rendered inside it. */
    children?: ReactNode | undefined;
};

/** The `Gio.SimpleAction` props {@link StatefulAction} and {@link ParameterAction} keep, with the name they require. */
type StatefulActionBaseProps = Omit<
    GSimpleActionProps,
    "name" | "state" | "parameterType" | "onActivate" | "onChangeState"
> & {
    /** Name the action is added under; menus and buttons refer to it as `app.<name>` or `win.<name>`. */
    name: string;
};

/**
 * Props of a {@link StatefulAction} whose state is a boolean or a string, with the GVariant type inferred from
 * the value. `T` narrows a string state to the application's own union of choices.
 */
type StatefulActionProps<T extends boolean | string = boolean | string> = StatefulActionBaseProps & {
    /** State the action reports: a boolean for a toggle, a string for a choice among item targets. */
    state: T;
    /** Called with the state a menu item, a button or an activation requests; render it as `state` to accept it. */
    onStateChange?: ((state: T) => void) | null | undefined;
    stateType?: undefined;
};

/** Props of a {@link StatefulAction} whose state has the GVariant type `stateType`. */
type TypedStatefulActionProps<S extends string> = StatefulActionBaseProps & {
    /** GVariant type string of the state, such as `"i"` or `"as"`; it cannot change while the action is rendered. */
    stateType: S;
    /** State the action reports, as a JavaScript value of type `stateType`. */
    state: VariantInput<S>;
    /** Called with the state a menu item, a button or an activation requests; render it as `state` to accept it. */
    onStateChange?: ((state: VariantValue<S>) => void) | null | undefined;
};

/** Props of a {@link ParameterAction} whose parameter has the GVariant type `parameterType`. */
type ParameterActionProps<S extends string> = StatefulActionBaseProps & {
    /** GVariant type string of the parameter, such as `"u"` or `"(is)"`; it cannot change while the action is rendered. */
    parameterType: S;
    /** Called with the target of the menu item or button that activates the action. */
    onActivate?: ((parameter: VariantValue<S>) => void) | null | undefined;
};

export {
    type ItemSizeProps,
    type RowPropsProps,
    type RecyclingProps,
    type StickToEndProps,
    type StickToStartProps,
    type FollowingProps,
    type EdgeReachedProps,
    type ViewableItemsProps,
    type RowMenuProps,
    type FlatnessProps,
    type ItemsSourceProps,
    type ScrollAlignment,
    type ScrollToItemOptions,
    type ColumnScrollToItemOptions,
    type FocusedCell,
    type ItemPlace,
    type SectionsSourceProps,
    type SourceProps,
    type ColumnViewOwnProps,
    type DropDownWidgetProps,
    type GridViewOwnProps,
    type ListViewOwnProps,
    type StatefulActionBaseProps,
    type SelectionProps,
    type ExpanderDescriptions,
    type ExpansionProps,
    type SortProps,
    type ColumnOrderProps,
    type FocusedCellProps,
    type DropDownOwnProps,
    type ListItem,
    type ListSection,
    type ListItemRenderArgs,
    type ListRowProps,
    type ListSectionRenderArgs,
    type ListItemRenderer,
    type ListItemFactoryProps,
    type ListRowPropsResolver,
    type ListSectionRenderer,
    type ItemKey,
    type ListModelOptions,
    type ItemFactoryRenderArgs,
    type ItemFactoryOptions,
    type HeaderFactoryRenderArgs,
    type TreeListModelOptions,
    type FlattenListModelOptions,
    type ColumnViewColumn,
    type ColumnViewProps,
    type DropDownProps,
    type GridViewProps,
    type ListViewProps,
    type ComboRowProps,
    type ToastOptions,
    type ToastController,
    type ToastProviderProps,
    type StatefulActionProps,
    type TypedStatefulActionProps,
    type ParameterActionProps,
};
