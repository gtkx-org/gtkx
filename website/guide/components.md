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

### ListView

`ListView<T, S>` wraps `Gtk.ListView`. Pass `items` as `{ id, value }` pairs plus a `renderItem`. Selection is controlled: update `selectedIds` from `onSelectionChanged` to retain the selection. To leave the selection to the user, pass `defaultSelectedIds` for a starting one, or set [`future.v3ControlledRestore`](/guide/controlled-props), under which leaving `selectedIds` out does the same.

<<< @/figures/guide/components-list-view.tsx [src/task-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-list-view-light.png" width="360" height="260" loading="lazy" alt="A window titled ListView with four task rows; Buy oat milk and Book the dentist are selected." />
    <img class="result-dark" src="/figures/guide-components-list-view-dark.png" width="360" height="260" loading="lazy" alt="A window titled ListView with four task rows; Buy oat milk and Book the dentist are selected." />
    <figcaption>Captured from the <a href="#listview"><code>ListView</code> sample</a> above, with two tasks selected.</figcaption>
</figure>

Nesting [`ListItem.children`](/reference/@gtkx/components/type-aliases/ListItem#children) turns the same component into an acyclic tree, with `expandedIds`, `defaultExpandedIds` and `onExpandedChange` driving expansion the same way.

IDs also give rows their identity. When items are inserted, removed or reordered, GTK keeps every row whose ID stays among the same siblings bound, so its component state survives, and only new rows mount. With [`shouldRecycle`](/reference/@gtkx/components/type-aliases/RecyclingProps#shouldrecycle), state stays with the GTK list item instead.

To group rows under headers, pass `sections` in place of `items`: each `ListSection` carries its own `data` array of items, and `renderHeader` draws the header above each group.

A chat or a log passes [`shouldStickToEnd`](/reference/@gtkx/components/type-aliases/StickToEndProps#shouldsticktoend) to stay at its newest row while rows arrive, until the user scrolls away; `GridView` and `ColumnView` take it too, and [`useStickToEnd`](/reference/@gtkx/components/functions/useStickToEnd) does the same for a `GtkListView` rendered directly.

### GridView

`GridView<T>` renders a grid with the same `items`, `renderItem`, and controlled selection as `ListView`.

### ColumnView

`ColumnView<T, S>` renders a multi-column table. Columns come from the `columns` prop, each one requiring `id`, `title`, and `renderCell`. Sorting is controlled: `onSortChanged` reports the header click, and you sort `items` before passing them in.

<<< @/figures/guide/components-column-view.tsx [src/employee-table.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-column-view-light.png" width="360" height="260" loading="lazy" alt="A window titled ColumnView with a table of four employees in Name and Team columns, sorted by name in ascending order." />
    <img class="result-dark" src="/figures/guide-components-column-view-dark.png" width="360" height="260" loading="lazy" alt="A window titled ColumnView with a table of four employees in Name and Team columns, sorted by name in ascending order." />
    <figcaption>Captured from the <a href="#columnview"><code>ColumnView</code> sample</a> above, sorted by the Name column.</figcaption>
</figure>

### DropDown

`DropDown<T, S>` takes `items`, or `sections` plus `renderHeader`, with single controlled selection through `selectedId` and `onSelectionChanged`.

<<< @/figures/guide/components-drop-down.tsx [src/source-type-picker.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-drop-down-light.png" width="360" height="260" loading="lazy" alt="A window titled DropDown with a drop-down button reading Article and its popup open below, listing Book, Article with a check mark, and Podcast." />
    <img class="result-dark" src="/figures/guide-components-drop-down-dark.png" width="360" height="260" loading="lazy" alt="A window titled DropDown with a drop-down button reading Article and its popup open below, listing Book, Article with a check mark, and Podcast." />
    <figcaption>Captured from the sample above after clicking the drop-down.</figcaption>
</figure>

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

## Toasts

Render a `ToastProvider`, and wrap the window's content in `ToastOverlay` inside it. Any descendant of the provider can call `useToast()` to show a notification, including components outside the overlay, such as window actions:

<<< @/figures/guide/components-toasts.tsx [src/notifications.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-toasts-light.png" width="360" height="260" loading="lazy" alt="A window titled Toasts with a Show notification button and, at the bottom, a toast reading Task saved with a dismiss button." />
    <img class="result-dark" src="/figures/guide-components-toasts-dark.png" width="360" height="260" loading="lazy" alt="A window titled Toasts with a Show notification button and, at the bottom, a toast reading Task saved with a dismiss button." />
    <figcaption>Captured from the sample above after clicking the button.</figcaption>
</figure>

Render `Notifications` inside an application window.

Give each window its own `ToastProvider`. A provider shows every toast in the `ToastOverlay` mounted last under it, so under one provider shared by two windows, every toast appears in the window whose overlay mounted last.

`useToast()` and `ToastOverlay` require a provider. [Rename, Trash, and Undo](/tutorial/trash-and-toasts#undo-from-a-toast) adds an Undo button to a trash operation.
