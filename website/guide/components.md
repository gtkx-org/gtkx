---
title: "Components"
description: "Render lists, tables and dropdowns from React state, and show toast notifications."
---

# Components

`@gtkx/components` renders native collections from data and render functions, either managing their GTK models and factories or handing them to you through hooks, and shares toasts through a provider. Its `StatefulAction` and `ParameterAction` declare an [action with a state or a parameter](/guide/actions#parameters-and-state) that is a plain value.

`@gtkx/components` is a separate install:

```bash
npm install @gtkx/components
```

See the [component reference](/reference/@gtkx/components/) for props.

<span id="tabs"></span><span id="native-tab-configuration"></span><span id="grid-cells"></span><span id="stack-pages"></span><span id="widgets-in-menus"></span>Tabs are on [Tab View Navigator](/guide/tab-view-navigator#tabs-without-the-navigator), grid cells and stack pages on [JSX Elements](/guide/jsx-elements#child-objects), and widgets in menus on [Actions and Shortcuts](/guide/actions#widgets-in-menus).

## List components

`GtkListView`, `GtkGridView` and `GtkColumnView` show the items of a GTK list model and create widgets only for the items GTK keeps bound: about 200 around the rows on screen, whatever the height of the view. `@gtkx/components` fills them from React in two ways:

- The components, `ListView`, `GridView`, `ColumnView`, `DropDown` and `ComboRow`, take an array of `{ id, value }` items and render functions. They hold selection, expansion and sort order as props keyed by ID, so use them when your app holds that state.
- The [list hooks](#list-hooks) return GTK's own model and factory for the view elements, which you combine with GTK's selection, sort, filter and section models. Use them when GTK should hold that state, when the data is already in a native model, or when you need a part of GTK's list API that the components do not expose.

Both cost about the same for each bound item. [Large lists](#large-lists) describes that cost, and those that grow with the number of rows.

A view scrolls only inside a `GtkScrolledWindow`, as in the samples below. Anywhere else it asks for the height of all its rows, so a long list makes its window taller than the screen.

### ListView

`ListView<T, S>` wraps `Gtk.ListView`. Pass `items` as `{ id, value }` pairs plus a `renderItem`. Selection is controlled: update `selectedIds` from `onSelectionChanged` to retain the selection. To leave the selection to the user, pass `defaultSelectedIds` for a starting one, or set [`future.v3ControlledRestore`](/guide/controlled-props), under which leaving `selectedIds` out does the same. A list given none of these selects nothing, and its arrow keys only move the focus.

<<< @/figures/guide/components-list-view.tsx [src/task-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-list-view-light.png" width="360" height="260" loading="lazy" alt="A window titled ListView with four task rows; Buy oat milk and Book the dentist are selected." />
    <img class="result-dark" src="/figures/guide-components-list-view-dark.png" width="360" height="260" loading="lazy" alt="A window titled ListView with four task rows; Buy oat milk and Book the dentist are selected." />
    <figcaption>Captured from the <a href="#listview"><code>ListView</code> sample</a> above, with two tasks selected.</figcaption>
</figure>

Nesting [`ListItem.children`](/reference/@gtkx/components/type-aliases/ListItem#children) turns the same component into an acyclic tree, with `expandedIds`, `defaultExpandedIds` and `onExpandedChange` driving expansion the same way. A row marked [`isExpandable`](/reference/@gtkx/components/type-aliases/ListItem#isexpandable) shows its expander before you load its children.

Collapsing a row deselects the rows inside it, as GTK does, and `onSelectionChanged` reports the selection that is left. Under [`future.v3KeptExpandedIds`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3keptexpandedids), `expandedIds` keeps the rows inside a collapsed row, so that they expand again with it, and the rows that have not loaded yet.

IDs also give rows their identity. When items are inserted, removed or reordered, GTK keeps every row whose ID stays among the same siblings bound, so its component state survives, and only new rows mount. Rows also keep their state when a list turns into a tree, when the list hides, and when it goes to another parent, as in a split view that collapses. A row that scrolls away unmounts once GTK unbinds its item, which can be a few rows past the edge of the view, and its component state is lost: keep state that must last, such as a draft, outside the row. With [`shouldRecycle`](/reference/@gtkx/components/type-aliases/RecyclingProps#shouldrecycle), state stays with the GTK list item instead. [Large lists](#large-lists) describes what a reorder of many rows keeps.

To scroll to an item, pass the view from the component's `ref` and the item's ID to [`scrollToItem`](/reference/@gtkx/components/functions/scrollToItem), which puts the item's row at the top, in the middle or at the bottom of the view. For the view's own methods that take a position, such as `scrollTo` with a focus flag, [`findPosition`](/reference/@gtkx/components/functions/findPosition) returns the row's. [`findId`](/reference/@gtkx/components/functions/findId) goes the other way, such as from the position that `onActivate` reports to the item's ID.

To group rows under headers, pass `sections` in place of `items`: each `ListSection` carries its own `data` array of items, and `renderHeader` draws the header above each group. A group [without items](/reference/@gtkx/components/type-aliases/ListSection#data) shows no header.

A chat or a log passes [`shouldStickToEnd`](/reference/@gtkx/components/type-aliases/StickToEndProps#shouldsticktoend) to stay at its newest row while rows arrive, until the user scrolls away. A newest-first feed or a sorted table passes [`shouldStickToStart`](/reference/@gtkx/components/type-aliases/StickToStartProps#shouldsticktostart) to stay at its first row while others arrive or move above it. `GridView` and `ColumnView` take both. [`useStickToEnd`](/reference/@gtkx/components/functions/useStickToEnd) does the same for a `GtkListView` rendered directly and for a `GtkScrolledWindow` whose content grows, such as a log in a `GtkTextView`.

To load a long list page by page, pass [`onEndReached`](/reference/@gtkx/components/type-aliases/EdgeReachedProps#onendreached), which runs as the user nears the last row, and also while the rows do not fill the view. It can run while a page is still loading, so check for that first:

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

[`onStartReached`](/reference/@gtkx/components/type-aliases/EdgeReachedProps#onstartreached) does the same at the first row, such as for the older messages of a chat. [`onViewableItemsChanged`](/reference/@gtkx/components/type-aliases/ViewableItemsProps#onviewableitemschanged) reports the IDs of the items on screen, such as to mark messages as read or to name the month at the top of a calendar. `GridView` and `ColumnView` take these props too.

### GridView

`GridView<T>` renders a grid with the same `items`, `renderItem`, and controlled selection as `ListView`.

### ColumnView

`ColumnView<T, S>` renders a multi-column table. Columns come from the `columns` prop, each one requiring `id`, `title`, and `renderCell`. Sorting is controlled: `onSortChanged` reports the header click, and you sort `items` before passing them in, which [Sorting and filtering](#sorting-and-filtering) explains.

<<< @/figures/guide/components-column-view.tsx [src/employee-table.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-column-view-light.png" width="360" height="260" loading="lazy" alt="A window titled ColumnView with a table of four employees in Name and Team columns, sorted by name in ascending order." />
    <img class="result-dark" src="/figures/guide-components-column-view-dark.png" width="360" height="260" loading="lazy" alt="A window titled ColumnView with a table of four employees in Name and Team columns, sorted by name in ascending order." />
    <figcaption>Captured from the <a href="#columnview"><code>ColumnView</code> sample</a> above, sorted by the Name column.</figcaption>
</figure>

The keyboard focus moves from row to row. To let the user reach single cells with the arrow keys, as in a spreadsheet, set [`isFocusable`](/reference/@gtkx/components/type-aliases/ColumnViewColumn#isfocusable) on their columns.

### Row menus

`ListView`, `GridView` and `ColumnView` open a context menu on their rows, from the pointer, touch or the keyboard. Pass the [menu](/guide/actions#menus) as [`rowMenu`](/reference/@gtkx/components/type-aliases/RowMenuProps#rowmenu). The rows share it, so use [`onSetupRowMenu`](/reference/@gtkx/components/type-aliases/RowMenuProps#onsetuprowmenu) to set the item that its actions work on, such as by selecting it:

```tsx
<ColumnView
    items={processes}
    columns={columns}
    selectedIds={selected}
    onSelectionChanged={setSelected}
    rowMenu={<GMenu items={[{ label: "End Process", action: "win.end-process" }]} />}
    onSetupRowMenu={(id) => setSelected([id])}
/>
```

A `GtkMenuButton` builds its popover and every menu item as soon as it has its `menuModel`, so with one in each row, a list builds about 200 menus before it appears. For a menu button in each row, render a `GtkButton` whose `GtkPopoverMenu` exists only while it is open:

<<< @/figures/guide/components-row-menu-button.tsx [src/document-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-row-menu-button-light.png" width="360" height="260" loading="lazy" alt="A window titled Row menus with four documents, each with a menu button at its end; the menu of Itinerary is open, listing Rename and Delete." />
    <img class="result-dark" src="/figures/guide-components-row-menu-button-dark.png" width="360" height="260" loading="lazy" alt="A window titled Row menus with four documents, each with a menu button at its end; the menu of Itinerary is open, listing Rename and Delete." />
    <figcaption>Captured from the sample above after clicking the menu button of Itinerary, in a window that declares <code>win.rename</code> and <code>win.delete</code>.</figcaption>
</figure>

### DropDown

`DropDown<T, S>` takes `items`, or `sections` plus `renderHeader`, with single controlled selection through `selectedId` and `onSelectionChanged`.

<<< @/figures/guide/components-drop-down.tsx [src/source-type-picker.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-drop-down-light.png" width="360" height="260" loading="lazy" alt="A window titled DropDown with a drop-down button reading Article and its popup open below, listing Book, Article with a check mark, and Podcast." />
    <img class="result-dark" src="/figures/guide-components-drop-down-dark.png" width="360" height="260" loading="lazy" alt="A window titled DropDown with a drop-down button reading Article and its popup open below, listing Book, Article with a check mark, and Podcast." />
    <figcaption>Captured from the sample above after clicking the drop-down.</figcaption>
</figure>

Set `enableSearch` to let the user search the popup. When the item values are objects, pass `itemText` to say which text the search matches, as in `itemText={(tag) => tag.name}`.

`ComboRow<T, S>` from `@gtkx/components` takes the same collection props and renders an `Adw.ComboRow`, the drop-down as a row for a preferences group. See the tutorial's [preferences chapter](/tutorial/preferences-and-theming) for an example.

### List hooks

[`useListModel(items, { key })`](/reference/@gtkx/components/functions/useListModel) returns a `Gio.ListModel` that holds one [`ItemObject`](/reference/@gtkx/components/classes/ItemObject) for each array item and follows the array by key, as the components follow IDs. [`useItemFactory(render)`](/reference/@gtkx/components/functions/useItemFactory) returns a factory for the view and a `cells` element: return `cells` anywhere in the component, and React renders each cell there, with the component's context. A selection model around the model holds the selection, and its positions are array indexes, so `tracks[position]` is the selected item:

<<< @/figures/guide/components-list-hooks.tsx [src/playlist.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-list-hooks-light.png" width="360" height="260" loading="lazy" alt="A window titled List hooks with four track rows; Night Train is selected." />
    <img class="result-dark" src="/figures/guide-components-list-hooks-dark.png" width="360" height="260" loading="lazy" alt="A window titled List hooks with four track rows; Night Train is selected." />
    <figcaption>Captured from the <a href="#list-hooks">hooks sample</a> above, with Night Train selected.</figcaption>
</figure>

A cell renders again when GTK binds it to another item or when its item's value changes, and also when its row moves if `render` reads `position`. The factory renders the cells of any model, including the [native models](#native-models) below, and takes `shouldRecycle` as the components do.

[`useTreeListModel`](/reference/@gtkx/components/functions/useTreeListModel) turns nested arrays into GTK's tree model, whose rows a `GtkTreeExpander` takes, and [`useFlattenListModel`](/reference/@gtkx/components/functions/useFlattenListModel) turns an array of sections into a sectioned model whose headers [`useHeaderFactory`](/reference/@gtkx/components/functions/useHeaderFactory) renders.

### Native models

Some data arrives in a `Gio.ListModel`, such as the files of a folder in a `Gtk.DirectoryList`. To hold its selection or sort order in your state, read its items with [`useListModelItems`](/reference/@gtkx/react/index/functions/useListModelItems) and pass them to a component:

<<< @/figures/guide/components-native-items.tsx [src/folder-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-native-items-light.png" width="360" height="260" loading="lazy" alt="A window titled Native models listing four files by name; notes.md is selected." />
    <img class="result-dark" src="/figures/guide-components-native-items-dark.png" width="360" height="260" loading="lazy" alt="A window titled Native models listing four files by name; notes.md is selected." />
    <figcaption>Captured from the <a href="#native-models">folder sample</a> above, with notes.md selected.</figcaption>
</figure>

The hook copies the whole model each time it changes, so render a large model through GTK's own models instead, as below. Render the view once the folder has loaded: GTK lists a large folder in batches, and a view rendered before the last batch drops the selected IDs it does not list yet.

To leave the state to GTK, give the model to a selection model and render its cells with `useItemFactory`, as the [sorting sample](#sorting-and-filtering) below does. GTK then holds the selection, and the selection model's `getSelection()` returns it as a `Gtk.Bitset` of positions. `ListItemFactory` is the element form of `useItemFactory`, for a place where you cannot call a hook, such as one column for each entry of an array.

### Sorting and filtering

Sort and filter array data in your state, before a component or `useListModel` receives it, as the [`ColumnView` sample](#columnview) does. A `GtkSortListModel` around a model from `useListModel` is slower: it reads every row, which creates the `ItemObject` the model otherwise creates only for bound items, and then calls into JavaScript once for every row to read a key through a `Gtk.ClosureExpression`, or once for every comparison with a `GtkCustomSorter`'s `sortFunc`. Measured at 100,000 rows, sorting through a closure expression took several times as long as sorting the array, and `sortFunc` tens of times as long. `GtkStringSorter` and `GtkNumericSorter` cannot read an `ItemObject` through a `Gtk.PropertyExpression`, because its `value` is a JavaScript field, not a property.

GTK's sorters are the faster choice when the data is already in a native model whose items hold the values in properties, such as a `Gtk.StringList` or a `Gio.ListStore` of objects with properties. A `Gtk.PropertyExpression` reads the property in C, so the sort never calls into JavaScript. A header click reaches the `ColumnView` component through `sortColumn`, `sortOrder` and `onSortChanged`. In a `GtkColumnView` element, give each column a `sorter`, and pass the view's own sorter from `view.getSorter()` to the sort model:

<<< @/figures/guide/components-sort-model.tsx [src/city-table.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-sort-model-light.png" width="360" height="300" loading="lazy" alt="A window titled Sorting with a table of six cities under a City header, sorted from Accra to Quito." />
    <img class="result-dark" src="/figures/guide-components-sort-model-dark.png" width="360" height="300" loading="lazy" alt="A window titled Sorting with a table of six cities under a City header, sorted from Accra to Quito." />
    <figcaption>Captured from the <a href="#sorting-and-filtering">sorting sample</a> above after clicking the City header.</figcaption>
</figure>

`GtkCustomFilter` and `GtkCustomSorter` take their functions as `filterFunc` and `sortFunc`, and `GtkAnyFilter`, `GtkEveryFilter` and `GtkMultiSorter` combine the filters and sorters you give them as children. The [element reference](/guide/jsx-elements#element-reference) lists their props.

### Large lists

React mounts a cell for each bound item, and in a column view one in each column, so a long list keeps about 200 rows mounted however few are on screen. A change that every cell reads, such as a context value, renders all of them.

When the list scrolls or is sorted, GTK binds rows to other items, and each of those rows mounts new cells with new widgets. With [`shouldRecycle`](/reference/@gtkx/components/type-aliases/RecyclingProps#shouldrecycle), the cells render again in place and keep their widgets, and state that belongs to an item must live outside its cells. Measured on a table of 600 rows and seven columns that re-sorted on each update, this took less than half the CPU time.

The components and `useListModel` keep a value and a key for each row in JavaScript and compare every key on each change, so the cost of a change grows with the number of rows. Measured at a million rows, appending one row to a `ListView` took a few hundred milliseconds; `useListModel` took between a third and a half as long, and held less than half as much memory.

A change that moves rows emits one `items-changed` over the rows that each moved item crosses, so GTK keeps the moved rows with their widgets, selection and focus. When that splice removes the focused, selected or first visible row, GTK reads every row it adds through JavaScript to find that row again, so the cost grows with the rows moved. A splice of more than 4,096 rows is emitted in blocks of 4,096 rows instead: GTK reads only the blocks that hold a row it tracks, a row that moves out of its block loses its selection and focus, and the view keeps its scroll position rather than following its rows. Reversing a million rows took about a second.

Rows kept outside JavaScript objects, such as millions of values in a typed array, can stay there behind a `Gio.ListModel` of your own, registered as [Implementing an interface](/guide/subclassing#implementing-an-interface) shows. GTK asks the model only for the items it binds, so the list mounts in the same time at any size, and `useItemFactory` renders the cells:

<<< @/figures/guide/components-large-list.tsx [src/reading-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-large-list-light.png" width="360" height="300" loading="lazy" alt="A window titled Large lists with a Sort button above a list of temperature readings." />
    <img class="result-dark" src="/figures/guide-components-large-list-dark.png" width="360" height="300" loading="lazy" alt="A window titled Large lists with a Sort button above a list of temperature readings." />
    <figcaption>Captured from the <a href="#large-lists">large list sample</a> above, showing the first of a million readings.</figcaption>
</figure>

Your model emits its own `items-changed`. After a re-sort, one signal over every row makes GTK read every row through JavaScript, which takes seconds at 100,000 rows, and keeps the selection and focus only if `vfuncGetItem` returns the same object for an item wherever it moves. Emitting the removal and then the insertion, as `sort` does above, costs only the bound rows, and the view starts again at its top with no selection or focus.

### Row height

GTK gives each row of a list, grid or column view its minimum height. Content whose minimum height is below its natural height collapses: a `GtkPicture` in a row of its own gets no height, and beside a label it shrinks to the label's height. Pass `vscrollPolicy={Gtk.ScrollablePolicy.NATURAL}` to the component or the view element to give each row its natural height.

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

Render `Notifications` inside an application window.

Give each window its own `ToastProvider`. A provider shows every toast in the `ToastOverlay` mounted last under it, so under one provider shared by two windows, every toast appears in the window whose overlay mounted last.

Inside an `AdwPreferencesDialog`, `useToast()` shows its toasts in the dialog and needs no provider. Toasts raised elsewhere while the dialog is open still go to the window.

Everywhere else, `useToast()` and `ToastOverlay` require a provider. [Rename, Trash, and Undo](/tutorial/trash-and-toasts#undo-from-a-toast) adds an Undo button to a trash operation.
