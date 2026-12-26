---
title: "Components"
description: "Render lists, tables and dropdowns from React state, and show toast notifications."
---

# Components

`@gtkx/components` renders lists, tables and drop-downs from data and render functions, and shows toasts. It also declares [actions with a state or a parameter](/guide/actions#parameters-and-state). Install it separately:

```bash
npm install @gtkx/components
```

See the [component reference](/reference/@gtkx/components/) for props.

<span id="tabs"></span><span id="native-tab-configuration"></span><span id="grid-cells"></span><span id="stack-pages"></span><span id="widgets-in-menus"></span>Tabs are on [Tab View Navigator](/guide/tab-view-navigator#tabs-without-the-navigator), grid cells and stack pages on [JSX Elements](/guide/jsx-elements#child-objects), and widgets in menus on [Advanced Elements](/guide/advanced-elements#widgets-in-menus).

## List components

`GtkListView`, `GtkGridView` and `GtkColumnView` show the items of a GTK list model and create widgets only for the items around the visible rows. `@gtkx/components` fills them from React in two ways:

- The components, `ListView`, `GridView`, `ColumnView`, `DropDown` and `ComboRow`, take an array of `{ id, value }` items and render functions. Use them when React holds the selection, the expanded rows and the sort order.
- <span id="list-hooks"></span><span id="native-models"></span><span id="sorting-and-filtering"></span><span id="large-lists"></span>The [list hooks](/guide/advanced-lists#list-hooks) give the view elements a model and a factory. Use them when GTK should hold that state, or when the data is already in a native model.

A view scrolls only inside a `GtkScrolledWindow`, as in the samples below. <span id="row-height"></span>If a picture in a row has no height, see [Troubleshooting](/guide/troubleshooting#a-picture-in-a-list-or-a-scrolled-page-has-no-height).

### ListView

Pass `ListView` its `items` as `{ id, value }` pairs, and a `renderItem`. Selection is controlled: update `selectedIds` from `onSelectionChanged` to retain the selection. A screen reader names a row only from its `rowProps`, so give each one an `accessibleLabel`:

<<< @/figures/guide/components-list-view.tsx [src/task-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-list-view-light.png" width="360" height="260" loading="lazy" alt="A window titled ListView with four task rows; Buy oat milk and Book the dentist are selected." />
    <img class="result-dark" src="/figures/guide-components-list-view-dark.png" width="360" height="260" loading="lazy" alt="A window titled ListView with four task rows; Buy oat milk and Book the dentist are selected." />
    <figcaption>Captured from the <a href="#listview"><code>ListView</code> sample</a> above, with two tasks selected.</figcaption>
</figure>

To render a tree, nest items in [`children`](/reference/@gtkx/components/type-aliases/ListItem#children), and control the expanded rows with `expandedIds` and `onExpandedChange`.

Keep state that must last, such as a draft, outside the row: a row that scrolls far away [loses its component state](/reference/@gtkx/components/type-aliases/ListItem#id).

To scroll to an item, pass the view from the component's `ref` and the item's ID to [`scrollToItem`](/reference/@gtkx/components/functions/scrollToItem).

To group rows under headers, pass `sections` in place of `items`: each `ListSection` carries its own `data` array of items, and `renderHeader` draws the header above each group.

A chat or a log passes [`shouldStickToEnd`](/reference/@gtkx/components/type-aliases/StickToEndProps#shouldsticktoend) to stay at its newest row while rows arrive. [`shouldStickToStart`](/reference/@gtkx/components/type-aliases/StickToStartProps#shouldsticktostart) does the same for the first row.

To load a long list page by page, pass [`onEndReached`](/reference/@gtkx/components/type-aliases/EdgeReachedProps#onendreached), which runs as the user nears the last row. It can run while a page is still loading, so check for that first:

```tsx
<ListView
    items={items}
    renderItem={({ item }) => <EntryRow entry={item} />}
    onEndReached={() => {
        if (hasNextPage && !isFetchingNextPage) {
            void fetchNextPage();
        }
    }}
/>
```

### GridView

`GridView` renders a grid with the same `items`, `renderItem`, and controlled selection as `ListView`.

### ColumnView

`ColumnView` renders a table from its `columns` prop. Sorting is controlled: `onSortChanged` reports the header click, and you sort `items` before passing them in:

<<< @/figures/guide/components-column-view.tsx [src/employee-table.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-column-view-light.png" width="360" height="260" loading="lazy" alt="A window titled ColumnView with a table of four employees in Name and Team columns, sorted by name in ascending order." />
    <img class="result-dark" src="/figures/guide-components-column-view-dark.png" width="360" height="260" loading="lazy" alt="A window titled ColumnView with a table of four employees in Name and Team columns, sorted by name in ascending order." />
    <figcaption>Captured from the <a href="#columnview"><code>ColumnView</code> sample</a> above, sorted by the Name column.</figcaption>
</figure>

### Empty lists

A list without items shows nothing. Render an `AdwStatusPage` in its place that says what belongs there:

<<< @/figures/guide/components-empty-list.tsx [src/tasks.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-empty-list-light.png" width="360" height="380" loading="lazy" alt="A window titled Tasks with a check mark icon, the title No Tasks, and the description Tasks you add appear here." />
    <img class="result-dark" src="/figures/guide-components-empty-list-dark.png" width="360" height="380" loading="lazy" alt="A window titled Tasks with a check mark icon, the title No Tasks, and the description Tasks you add appear here." />
    <figcaption>Captured from the sample above with no tasks.</figcaption>
</figure>

### Opening a row

`onActivate` runs when the user double-clicks a row or presses Enter on it. It receives the row's position, and [`findId`](/reference/@gtkx/components/functions/findId) returns the ID of the item there:

```tsx
<ListView
    items={items}
    renderItem={({ item }) => <TaskRow task={item} />}
    onActivate={(position, view) => {
        const id = findId(view, position);
        if (id !== null) onOpen(id);
    }}
/>
```

`GridView` and `ColumnView` take the same handler. Set `singleClickActivate` to open a row with one click.

### Row menus

`ListView`, `GridView` and `ColumnView` open a context menu on their rows, from the pointer, touch or the keyboard. Pass the [menu](/guide/actions#menus) as [`rowMenu`](/reference/@gtkx/components/type-aliases/RowMenuProps#rowmenu). The rows share it, so use [`onSetupRowMenu`](/reference/@gtkx/components/type-aliases/RowMenuProps#onsetuprowmenu) to set the item that its actions work on, such as by selecting it:

```tsx
<ColumnView
    items={processes}
    columns={columns}
    selectedIds={selected}
    onSelectionChanged={setSelected}
    rowMenu={
        <GMenu
            items={[{ label: "End Process", action: "win.end-process" }]}
        />
    }
    onSetupRowMenu={(id) => setSelected([id])}
/>
```

For a menu button in each row, see [Menu buttons in rows](/guide/advanced-lists#menu-buttons-in-rows).

### DropDown

`DropDown` takes `items`, or `sections` plus `renderHeader`, with single controlled selection through `selectedId` and `onSelectionChanged`:

<<< @/figures/guide/components-drop-down.tsx [src/source-type-picker.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-drop-down-light.png" width="360" height="260" loading="lazy" alt="A window titled DropDown with a drop-down button reading Article and its popup open below, listing Book, Article with a check mark, and Podcast." />
    <img class="result-dark" src="/figures/guide-components-drop-down-dark.png" width="360" height="260" loading="lazy" alt="A window titled DropDown with a drop-down button reading Article and its popup open below, listing Book, Article with a check mark, and Podcast." />
    <figcaption>Captured from the sample above after clicking the drop-down.</figcaption>
</figure>

Set `enableSearch` to let the user search the popup, and `itemText` when the item values are objects.

`ComboRow` takes the same collection props and renders an `Adw.ComboRow`, the drop-down as a row for a preferences group. See the tutorial's [preferences chapter](/tutorial/preferences-and-theming) for an example.

### GtkListBox

`GtkListBox` takes JSX rows directly, making it suitable for short lists such as a sidebar or settings group. Its `selectedIndex` prop controls the selected row, as it does the selected child of a `GtkFlowBox`:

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

Give each window its own `ToastProvider`.

[Rename, Trash, and Undo](/tutorial/trash-and-toasts#undo-from-a-toast) adds an Undo button to a trash operation.
