---
title: "Components"
description: "Render lists, tables, dropdowns, grid cells, stack pages, tabs, menu widgets, and toast notifications from React state."
---

# Components

`@gtkx/components` renders native collections from data and render functions, managing their GTK models and factories, and shares toasts through a provider. Its `StatefulAction` declares an [action with state](/guide/actions#parameters-and-state) from a plain value. This page also covers the JSX elements these components sit beside: `GtkListBox`, tabs, grid cells, stack pages and widgets in menus.

`@gtkx/components` is a separate install:

```bash
npm install @gtkx/components
```

See the [component reference](/reference/@gtkx/components/) for props. Hooks that connect GObject state to React come from [`@gtkx/react`](/reference/@gtkx/react/).

## List components

Item ids are strings, and the list components can narrow them to your own union. Type the items as `ListItem<T, I>`, where `I` is the union of ids, and `selectedId`, `selectedIds`, `expandedIds` and their handlers use `I` instead of `string`:

```tsx
type Scheme = "light" | "dark";

const schemes: ListItem<string, Scheme>[] = [
    { id: "light", value: "Light" },
    { id: "dark", value: "Dark" },
];

<DropDown items={schemes} selectedId={scheme} onSelectionChanged={(id) => id && setScheme(id)} />;
```

### ListView

`ListView<T, S>` wraps `Gtk.ListView`. Pass `items` as `{ id, value }` pairs plus a `renderItem`. Selection is controlled: update `selectedIds` from `onSelectionChanged` to retain the selection. Like a React input's `onChange`, `onSelectionChanged` reports what the user or the widget changes, not the `selectedIds` you pass in. It also reports the remaining selection when an item named by `selectedIds` is not in the list.

<<< @/figures/guide/components-list-view.tsx [src/task-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-list-view-light.png" width="360" height="260" loading="lazy" alt="A window titled ListView with four task rows; Buy oat milk and Book the dentist are selected." />
    <img class="result-dark" src="/figures/guide-components-list-view-dark.png" width="360" height="260" loading="lazy" alt="A window titled ListView with four task rows; Buy oat milk and Book the dentist are selected." />
    <figcaption>Captured from the <a href="#listview"><code>ListView</code> sample</a> above, with two tasks selected.</figcaption>
</figure>

The tutorial's [note list](/tutorial/the-note-editor#select-the-open-note) derives `selectedIds` from the current route.

Nesting `ListItem.children` turns the same component into an acyclic tree, with `expandedIds` and `onExpandedChange` driving expansion the same way. Keep item IDs stable and unique across the collection, including nested items, since selection and expansion name rows by ID. Section IDs must be unique among sections.

IDs also give rows their identity. When items are inserted, removed or reordered, GTK keeps every row whose ID stays among the same siblings bound, so its component state survives, and only new rows mount. A row that moves keeps its state in a flat list, grid, table or section; a tree row that moves among its siblings remounts, because GTK rebuilds its tree node. A reorder that moves more than about a thousand rows at once updates rows in place instead, and the rows that move there remount. An ID repeated among siblings pairs rows by their order.

When every item is known to be a leaf, pass `isFlat` to `ListView` or `ColumnView`. This skips tree discovery when synchronizing large collections. Leave it out when any item has children: those items would render as plain rows that never expand.

To group rows under headers, pass `sections` in place of `items`: each `ListSection` carries its own `data` array of items, and `renderHeader` draws the header above each group. `ColumnView` and `DropDown` accept the same pair.

A row's content is not the row a screen reader announces: GTK names a list row only from its own accessible label. Pass `rowProps` to name or describe each row, or to make one unselectable, unactivatable or unfocusable. It receives the same arguments as `renderItem`; `GridView`, `ColumnView` and `ListItemFactory` accept it too.

```tsx
<ListView<Task>
    items={tasks.map((task) => ({ id: task.id, value: task }))}
    rowProps={({ item }) => ({
        accessibleLabel: item.title,
        isSelectable: !item.isArchived,
    })}
    renderItem={({ item }) => <TaskRow task={item} />}
/>
```

### GridView

`GridView<T>` renders a grid with the same `items`, `renderItem`, controlled selection, and size estimates as `ListView`. A grid is always flat: it takes no `sections` and ignores `children`. Use `minColumns` and `maxColumns` to size the grid, and `singleClickActivate` and `onActivate` for activation.

### ColumnView

`ColumnView<T, S>` renders a multi-column table. Columns come from the `columns` prop, each one requiring `id`, `title`, and `renderCell`. Sorting is controlled: `onSortChanged` reports the header click, and the caller sorts `items` before passing them in.

<<< @/figures/guide/components-column-view.tsx [src/employee-table.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-column-view-light.png" width="360" height="260" loading="lazy" alt="A window titled ColumnView with a table of four employees in Name and Team columns, sorted by name in ascending order." />
    <img class="result-dark" src="/figures/guide-components-column-view-dark.png" width="360" height="260" loading="lazy" alt="A window titled ColumnView with a table of four employees in Name and Team columns, sorted by name in ascending order." />
    <figcaption>Captured from the <a href="#columnview"><code>ColumnView</code> sample</a> above, sorted by the Name column.</figcaption>
</figure>

`ColumnView` also supports trees through `ListItem.children`, `expandedIds`, and `onExpandedChange`. The first visible column draws the expander and indentation; the other columns stay aligned at each depth. Hiding that column with `visible: false` moves the expander to the next visible column. Set `hasExpander` on a column to draw them there instead, such as the subject column of a message list whose status icons come first.

### DropDown

`DropDown<T, S>` takes `items`, or `sections` plus `renderHeader`, with single controlled selection through `selectedId` and `onSelectionChanged`. Primitive values display as labels by default; `null` and `undefined` leave the display empty. Objects and other structured values require `renderItem`, which draws both the selected value and the popup rows. Use `renderListItem` to override only the popup rows.

<<< @/figures/guide/components-drop-down.tsx [src/source-type-picker.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-drop-down-light.png" width="360" height="260" loading="lazy" alt="A window titled DropDown with a drop-down button reading Article and its popup open below, listing Book, Article with a check mark, and Podcast." />
    <img class="result-dark" src="/figures/guide-components-drop-down-dark.png" width="360" height="260" loading="lazy" alt="A window titled DropDown with a drop-down button reading Article and its popup open below, listing Book, Article with a check mark, and Podcast." />
    <figcaption>Captured from the sample above after clicking the drop-down.</figcaption>
</figure>

The callback receives `null` when the model becomes empty.

GTK names a drop-down after its selected item: its template labels the drop-down by the item shown on its button, and that relation outranks `accessibleLabel`. To give it a fixed name, pass a visible label in `accessibleLabelledBy`.

`ComboRow<T, S>` from `@gtkx/components` takes the same collection props and renders an `Adw.ComboRow`, the drop-down as a row for a preferences group. See the tutorial's [preferences chapter](/tutorial/preferences-and-theming) for an example.

### Native models

When a native `Gio.ListModel` already holds the data, such as a `Gtk.StringList` behind a `Gtk.FilterListModel`, keep the model and use `ListItemFactory` as the view's factory. Its `renderItem` receives each model object:

```tsx
import { ListItemFactory } from "@gtkx/components";
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkInscription, GtkListView, GtkNoSelection } from "@gtkx/jsx/gtk";

<GtkListView
    model={<GtkNoSelection model={words} />}
    factory={
        <ListItemFactory<Gtk.StringObject>
            rowProps={({ item }) => ({ accessibleLabel: item.getString() })}
            renderItem={({ item }) => (
                <GtkInscription text={item.getString()} />
            )}
        />
    }
/>
```

### GtkListBox

`GtkListBox` takes JSX rows directly, making it suitable for short lists such as a sidebar or settings group. Its `selectedIndex` prop controls the selected row:

<<< @/figures/guide/components-list-box.tsx [src/sidebar.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-list-box-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkListBox with a sidebar of four views; Today is selected." />
    <img class="result-dark" src="/figures/guide-components-list-box-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkListBox with a sidebar of four views; Today is selected." />
    <figcaption>Captured from the <a href="#gtklistbox"><code>GtkListBox</code> sample</a> above, with Today selected.</figcaption>
</figure>

Leave `selectedIndex` out for native selection, or set it to keep selection under application control. Use `-1` or `null` to clear it. If the desired row has not mounted yet, GTKX keeps the current selection and applies the index once that row exists.

GTKX suppresses `onRowSelected` while applying its own selection updates and while a commit adds or removes rows, so removing the selected row from your state doesn't call it with `null`. Other native selection changes still reach the handler, including changes made through native methods. Update the controlled value in that handler to keep the new selection; otherwise GTKX restores the requested row.

## Tabs

Ordinary `AdwTabView` children work for tabs that share their parent's React lifetime. For tabs the user opens, closes, reorders and drags between windows, use the [tab view navigator](/guide/navigation#tab-view-navigator) from `@gtkx/navigation`, which keeps the open tabs in navigation state and follows native transfers.

A JSX tab stays open while React renders it. To let the user close tabs with their close buttons or the tab overview, handle `onClosePage`: remove the page from the state that renders it and confirm the close. Without a handler, the close does nothing and GTKX warns in development; see [Closing](/guide/modals-and-portals#closing).

<<< @/figures/guide/components-tabs.tsx [src/documents.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-tabs-light.png" width="400" height="260" loading="lazy" alt="A window titled AdwTabView with a tab bar holding a selected Notes tab with a close button and an Ideas tab, above the Notes page." />
    <img class="result-dark" src="/figures/guide-components-tabs-dark.png" width="400" height="260" loading="lazy" alt="A window titled AdwTabView with a tab bar holding a selected Notes tab with a close button and an Ideas tab, above the Notes page." />
    <figcaption>Captured from the sample above. The tab bar shows a tab for each page the component renders.</figcaption>
</figure>

`onNotifySelectedPage` reports the selection libadwaita makes: the first page once the view mounts, and the neighbour it selects after your state drops the selected page, so a window subtitle or per-tab action mirrored from that handler stays current.

### Native tab configuration

`AdwTabPage` accepts `pinned` in ordinary JSX. Updating it pins or unpins the page through its current native view. Reordering keyed JSX pages preserves the requested relative order within each pin group. Pinning a page follows libadwaita’s insertion order.

Both `AdwTabBar` and `AdwTabOverview` accept `extraDropTarget`, so supported drag actions and data types can follow React state:

```tsx
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import { AdwTabBar } from "@gtkx/jsx/adw";

<AdwTabBar
    view={view}
    extraDropTarget={{
        actions: Gdk.DragAction.COPY,
        types: [GObject.typeFromName("gchararray")],
    }}
    onExtraDragDrop={(page, value) => {
        const title = value.getString();
        if (title === null) return false;
        renameTab(page, title);
        return true;
    }}
/>
```

Here `renameTab` updates the state the page's `title` prop comes from. Removing `extraDropTarget` disables the additional drop target. Types can be GType values or generated classes. Use explicit `null` when clearing nullable object props such as a tab's `icon`.

## Grid cells

GTK places a widget in a `GtkGrid` through the layout manager's child object, which GtkBuilder writes as a `<layout>` element and C code sets with `gtk_grid_attach`. Wrap each child of the grid in `GtkGridLayoutChild` and give it the cell's `column` and `row`, plus `columnSpan` or `rowSpan` to cover several cells:

<<< @/figures/guide/components-grid.tsx [src/name-grid.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-grid-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkGrid with a Name label and an Edit button in the first row and a Save button spanning both columns in the second." />
    <img class="result-dark" src="/figures/guide-components-grid-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkGrid with a Name label and an Edit button in the first row and a Save button spanning both columns in the second." />
    <figcaption>Captured from the <a href="#grid-cells">grid sample</a> above.</figcaption>
</figure>

The grid creates the layout child for the widget, and changing `column` or `row` moves it. A child without the wrapper sits in the first cell. Other layout managers' child objects work the same way, such as `GtkFixedLayoutChild` for a widget's `transform` inside a `GtkFixed`, which [Animations](/guide/animations#moving-widgets) animates.

## Stack pages

`GtkStack`, `AdwViewStack` and `GtkNotebook` keep a page object for each child, which holds the child's name, title and icon, or its tab label. Wrap each child in the matching page element, `GtkStackPage`, `AdwViewStackPage` or `GtkNotebookPage`, and set those properties on it. The container creates the page object when the child is added, as a grid does for its layout children:

<<< @/figures/guide/components-stack.tsx [src/editor.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-stack-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkStack with a switcher of two buttons, Source selected and Preview, above the text Markdown source." />
    <img class="result-dark" src="/figures/guide-components-stack-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkStack with a switcher of two buttons, Source selected and Preview, above the text Markdown source." />
    <figcaption>Captured from the sample above. The switcher takes its buttons from the page titles.</figcaption>
</figure>

The switcher shows a button for each page `title`. To switch pages from state instead, set `visibleChildName` to a page's `name`, as the tutorial's [Markdown preview](/tutorial/the-markdown-preview#switch-between-editor-and-preview) does. For a few peer sections with a view switcher in the header bar, the [tab navigator](/guide/navigation#tab-navigator) renders the `AdwViewStack` for you.

A notebook tab can show any widget, such as a label with a close button: pass it to the page's `tab` prop instead of setting `tabLabel`.

## Widgets in menus

A popover menu can show a widget in place of a menu item, as GNOME Text Editor does with its style selector. Give the item a `custom` ID and pass the widget under that ID in `customChildren` on the `GtkMenuButton`, `GtkPopoverMenu` or `GtkPopoverMenuBar` showing the menu, as GtkBuilder's `<child type="ID">` does:

<<< @/figures/guide/components-menu-widget.tsx [src/components/app-menu.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-menu-widget-light.png" width="600" height="300" loading="lazy" alt="The Notes window with its main menu open: a row of linked System, Light and Dark buttons with System selected, a separator, and a Preferences item with Ctrl+,." />
    <img class="result-dark" src="/figures/guide-components-menu-widget-dark.png" width="600" height="300" loading="lazy" alt="The Notes window with its main menu open: a row of linked System, Light and Dark buttons with System selected, a separator, and a Preferences item with Ctrl+,." />
    <figcaption>Captured from the sample above with the menu open, in a window that declares <code>win.preferences</code>.</figcaption>
</figure>

The widget stays in its item when the model or its items change. An ID with no matching item leaves its widget out of the menu. [Menus](/guide/actions#menus) covers the other item attributes, such as `hiddenWhen` and `accel`.

## Toasts

Render a `ToastProvider`, and wrap the window's content in `ToastOverlay` inside it. Any descendant of the provider can call `useToast()` to show a notification, including components outside the overlay, such as window actions:

<<< @/figures/guide/components-toasts.tsx [src/notifications.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-toasts-light.png" width="360" height="260" loading="lazy" alt="A window titled Toasts with a Show notification button and, at the bottom, a toast reading Task saved with a dismiss button." />
    <img class="result-dark" src="/figures/guide-components-toasts-dark.png" width="360" height="260" loading="lazy" alt="A window titled Toasts with a Show notification button and, at the bottom, a toast reading Task saved with a dismiss button." />
    <figcaption>Captured from the sample above after clicking the button.</figcaption>
</figure>

Render `Notifications` inside an application window. Clicking the button shows a toast over the content. Use `useMarkup: false` for titles that should display literally, including user text.

`show()` returns the native `Adw.Toast`. Pass `buttonLabel` and `onButtonClicked` to add an action, and `onDismissed` when cleanup depends on its dismissal. Call `dismiss()` on the returned toast to close it, or the controller's `dismissAll()` to clear the overlay.

`ToastOverlay` takes the props of `AdwToastOverlay`. `useToast()` and `ToastOverlay` require a provider. Show toasts from events or effects after the overlay mounts; calling `show()` before then creates a toast without displaying it. With more than one overlay under a provider, toasts go to the one mounted last. [Rename, Trash, and Undo](/tutorial/trash-and-toasts#undo-from-a-toast) adds an Undo button to a trash operation.
