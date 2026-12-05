---
title: "Components"
description: "Render lists, tables and dropdowns from React state, and show toast notifications."
---

# Components

`@gtkx/components` renders native collections from data and render functions, managing their GTK models and factories, and shares toasts through a provider. Its `StatefulAction` declares an [action with state](/guide/actions#parameters-and-state) from a plain value.

`@gtkx/components` is a separate install:

```bash
npm install @gtkx/components
```

See the [component reference](/reference/@gtkx/components/) for props.

<span id="tabs"></span><span id="native-tab-configuration"></span><span id="grid-cells"></span><span id="stack-pages"></span><span id="widgets-in-menus"></span>Tabs are on [Tab View Navigator](/guide/tab-view-navigator#tabs-without-the-navigator), grid cells and stack pages on [JSX Elements](/guide/jsx-elements#child-objects), and widgets in menus on [Actions and Shortcuts](/guide/actions#widgets-in-menus).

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

Nesting `ListItem.children` turns the same component into an acyclic tree, with `expandedIds` and `onExpandedChange` driving expansion the same way. Keep item IDs stable and unique across the collection, including nested items, since selection and expansion name rows by ID. Section IDs must be unique among sections.

IDs also give rows their identity. When items are inserted, removed or reordered, GTK keeps every row whose ID stays among the same siblings bound, so its component state survives, and only new rows mount. A moved tree row, or a row in a reorder of more than about a thousand rows, remounts instead; the [`ListItem.id` reference](/reference/@gtkx/components/type-aliases/ListItem#id) lists these cases.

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

`ColumnView` also supports trees through `ListItem.children`, `expandedIds`, and `onExpandedChange`. The first visible column draws the expander and indentation; the other columns stay aligned at each depth. Set `hasExpander` on a column to draw them there instead, such as the subject column of a message list whose status icons come first.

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

### A model that does not hold the rows

`items` and native models that hold their rows spend one item per row. Rows kept outside objects — millions of scanned files in typed arrays, say — are the wrong shape for that: one `ListItem` each at 72 bytes, all allocated up front. A JavaScript `Gio.ListModel` keeps the rows where they are and returns an object only for the position requested:

```tsx
import { ListItemFactory } from "@gtkx/components";
import * as Gio from "@gtkx/gi/gio";
import { Object, TYPE_OBJECT } from "@gtkx/gi/gobject";
import { GtkInscription, GtkListView, GtkNoSelection } from "@gtkx/jsx/gtk";
import { registerClass } from "@gtkx/runtime";

class ScansBase extends Object implements Gio.ListModelImpl {
    declare itemsChanged: Gio.ListModel["itemsChanged"];
    // A million scan results, in typed arrays: no object per row.
    ids = new BigUint64Array(1_000_000);
    order = Uint32Array.from(this.ids.keys());

    vfuncGetItemType(): bigint {
        return TYPE_OBJECT;
    }

    vfuncGetNItems(): number {
        return this.order.length;
    }

    vfuncGetItem(position: number): Object | null {
        return position < this.order.length ? new Object() : null;
    }
}

const Scans = registerClass(ScansBase, {
    typeName: "ExampleScans",
    implements: [Gio.ListModel],
});
```

Each row renders from the position, so nothing scales with the row count: a position fetches its row, and a row scrolled out of view is released:

```tsx
<GtkListView
    model={<GtkNoSelection model={new Scans()} />}
    factory={
        <ListItemFactory<Object>
            renderItem={({ index }) => (
                <GtkInscription text={`Scan ${Number(scans.ids[scans.order[index]])}`} />
            )}
        />
    }
/>
```

Re-sorting is announced through `itemsChanged(position, removed, added)`. Keep the announcement as narrow as the real change: the wholesale form, `itemsChanged(0, n, n)`, is correct for a whole-list reorder, but it makes GTK fetch every row through JavaScript while it looks for the rows it tracks — reversing 100,000 rows measured 2038 ms — so announce the range that actually moved where a change is local, and let a wholesale re-sort pay for what it does.

### GtkListBox

`GtkListBox` takes JSX rows directly, making it suitable for short lists such as a sidebar or settings group. Its `selectedIndex` prop controls the selected row:

<<< @/figures/guide/components-list-box.tsx [src/sidebar.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-list-box-light.png" width="360" height="260" loading="lazy" alt="A window titled GtkListBox with a sidebar of four views; Today is selected." />
    <img class="result-dark" src="/figures/guide-components-list-box-dark.png" width="360" height="260" loading="lazy" alt="A window titled GtkListBox with a sidebar of four views; Today is selected." />
    <figcaption>Captured from the <a href="#gtklistbox"><code>GtkListBox</code> sample</a> above, with Today selected.</figcaption>
</figure>

Leave `selectedIndex` out for native selection, or set it to keep selection under application control. Use `-1` or `null` to clear it. If the desired row has not mounted yet, GTKX keeps the current selection and applies the index once that row exists.

`onRowSelected` reports native selection changes, including ones made through native methods, but not GTKX's own selection updates or rows a commit removes, so update the controlled value there to keep a new selection; otherwise GTKX restores the requested row.

## Toasts

Render a `ToastProvider`, and wrap the window's content in `ToastOverlay` inside it. Any descendant of the provider can call `useToast()` to show a notification, including components outside the overlay, such as window actions:

<<< @/figures/guide/components-toasts.tsx [src/notifications.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-toasts-light.png" width="360" height="260" loading="lazy" alt="A window titled Toasts with a Show notification button and, at the bottom, a toast reading Task saved with a dismiss button." />
    <img class="result-dark" src="/figures/guide-components-toasts-dark.png" width="360" height="260" loading="lazy" alt="A window titled Toasts with a Show notification button and, at the bottom, a toast reading Task saved with a dismiss button." />
    <figcaption>Captured from the sample above after clicking the button.</figcaption>
</figure>

Render `Notifications` inside an application window. Use `useMarkup: false` for titles that should display literally, including user text.

`show()` returns the native `Adw.Toast`. Pass `buttonLabel` and `onButtonClicked` to add an action, and `onDismissed` when cleanup depends on its dismissal. Call `dismiss()` on the returned toast to close it, or the controller's `dismissAll()` to clear the overlay.

`ToastOverlay` takes the props of `AdwToastOverlay`. `useToast()` and `ToastOverlay` require a provider. Show toasts from events or effects after the overlay mounts; calling `show()` before then creates a toast without displaying it. With more than one overlay under a provider, toasts go to the one mounted last. [Rename, Trash, and Undo](/tutorial/trash-and-toasts#undo-from-a-toast) adds an Undo button to a trash operation.
