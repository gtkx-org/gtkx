---
title: "Advanced Lists"
description: "Use native models, sort and filter them, and keep large lists fast."
---

# Advanced Lists

The [list components](/guide/components#list-components) take arrays and leave the selection and the order to React. This page is for lists whose model, selection or order GTK holds, and for lists that have grown slow. Its samples use `@gtkx/components`.

## List hooks

[`useListModel`](/reference/@gtkx/components/functions/useListModel) returns a `Gio.ListModel` that follows an array by key. [`useItemFactory`](/reference/@gtkx/components/functions/useItemFactory) returns a factory for the view, and a `cells` element that you return from the component so that React can render the cells. A screen reader names a row of a list view only from the label that the cell sets on its `listItem`. A selection model around the model holds the selection, and its positions are array indexes. The model takes a new array in a layout effect, so when your state holds the selection, set it in a layout effect after `useListModel`, not with the `selected` prop:

<<< @/figures/guide/components-list-hooks.tsx [src/playlist.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-list-hooks-light.png" width="360" height="260" loading="lazy" alt="A window titled List hooks with four track rows; Night Train is selected." />
    <img class="result-dark" src="/figures/guide-components-list-hooks-dark.png" width="360" height="260" loading="lazy" alt="A window titled List hooks with four track rows; Night Train is selected." />
    <figcaption>Captured from the <a href="#list-hooks">hooks sample</a> above, with Night Train selected.</figcaption>
</figure>

[`useTreeListModel`](/reference/@gtkx/components/functions/useTreeListModel) turns nested arrays into a tree model, and [`useFlattenListModel`](/reference/@gtkx/components/functions/useFlattenListModel) turns an array of sections into a model whose headers [`useHeaderFactory`](/reference/@gtkx/components/functions/useHeaderFactory) renders.

## Native models

Some data arrives in a `Gio.ListModel`, such as the files of a folder in a `Gtk.DirectoryList`. To hold its selection or sort order in React state, read its items with [`useListModelItems`](/reference/@gtkx/react/index/functions/useListModelItems) and pass them to a component. Render the view once the folder has loaded, or it drops the selected IDs that are not listed yet:

<<< @/figures/guide/components-native-items.tsx [src/folder-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-native-items-light.png" width="360" height="260" loading="lazy" alt="A window titled Native models listing four files by name; notes.md is selected." />
    <img class="result-dark" src="/figures/guide-components-native-items-dark.png" width="360" height="260" loading="lazy" alt="A window titled Native models listing four files by name; notes.md is selected." />
    <figcaption>Captured from the <a href="#native-models">folder sample</a> above, with notes.md selected.</figcaption>
</figure>

When the model is large, or GTK should hold the selection and the order, give the model itself to a selection model and render its cells with `useItemFactory`, as the sample under [Sorting and filtering](#sorting-and-filtering) does.

### Follow a property of every item

A hook cannot run in a loop, so a component that sorts, sums or compares a property across a list cannot call `useProperty` for each item. Subscribe to all the objects with React's [`useSyncExternalStore`](https://react.dev/reference/react/useSyncExternalStore) and compute the result in its snapshot:

<<< @/figures/guide/native-state-refresh-rate.ts [src/hooks/use-highest-refresh-rate.ts]

React renders the component again when the snapshot is no longer the same value, so return a number or a string, not a new array. To sort by the property, join the values into one string and split it while rendering.

## Sorting and filtering

Sort and filter array data in React state, before a component or `useListModel` receives it. A `GtkSortListModel` around a model from `useListModel` is slower, because it calls into JavaScript for every row.

GTK's sorters are the faster choice when the data is already in a native model whose items hold the values in properties, such as a `Gtk.StringList`. A `Gtk.PropertyExpression` reads the property without calling into JavaScript. Give each column of a `GtkColumnView` a `sorter`, and pass the view's own sorter from `view.getSorter()` to the sort model:

<<< @/figures/guide/components-sort-model.tsx [src/city-table.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-sort-model-light.png" width="360" height="300" loading="lazy" alt="A window titled Sorting with a table of six cities under a City header, sorted from Accra to Quito." />
    <img class="result-dark" src="/figures/guide-components-sort-model-dark.png" width="360" height="300" loading="lazy" alt="A window titled Sorting with a table of six cities under a City header, sorted from Accra to Quito." />
    <figcaption>Captured from the <a href="#sorting-and-filtering">sorting sample</a> above after clicking the City header.</figcaption>
</figure>

A `GtkFilterListModel` filters a native model in the same way, with a `filter` such as a `GtkStringFilter`.

## Large lists

The components and `useListModel` compare every key on each change, so the cost of a change grows with the number of rows. For a table that re-sorts often, turn on [`shouldRecycle`](/reference/@gtkx/components/type-aliases/RecyclingProps#shouldrecycle), which keeps the widgets of its cells.

### Menu buttons in rows

A `GtkMenuButton` builds its popover and every menu item as soon as it has its `menuModel`, so a list with one in each row builds all those menus before it appears. Render a `GtkButton` whose `GtkPopoverMenu` exists only while it is open:

<<< @/figures/guide/components-row-menu-button.tsx [src/document-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-row-menu-button-light.png" width="360" height="260" loading="lazy" alt="A window titled Row menus with four documents, each with a menu button at its end; the menu of Itinerary is open, listing Rename and Delete." />
    <img class="result-dark" src="/figures/guide-components-row-menu-button-dark.png" width="360" height="260" loading="lazy" alt="A window titled Row menus with four documents, each with a menu button at its end; the menu of Itinerary is open, listing Rename and Delete." />
    <figcaption>Captured from the sample above after clicking the menu button of Itinerary, in a window that declares <code>win.rename</code> and <code>win.delete</code>.</figcaption>
</figure>

### Images in rows

A `GtkPicture` or `GtkImage` given a `file` decodes it on the main thread, so a list of images stutters while it scrolls. Load the images with [glycin](https://gnome.pages.gitlab.gnome.org/glycin/) instead, which decodes them in another process.

Install glycin's development package, `glycin-gtk4-devel` on Fedora or `libglycin-gtk4-2-dev` on Ubuntu, and add `"Gly-2"` and `"GlyGtk4-2"` to [`libraries`](/reference/@gtkx/config/index/type-aliases/Config#libraries). Install [`p-limit`](https://github.com/sindresorhus/p-limit) too: the hook loads at most 16 images at a time, because glycin 2.1 stops answering at about 500:

```ts [src/use-texture.ts]
import type * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as Gly from "@gtkx/gi/gly";
import * as GlyGtk4 from "@gtkx/gi/glygtk4";
import pLimit from "p-limit";
import { useEffect, useState } from "react";

const limit = pLimit(16);

const loadTexture = async (path: string, signal: AbortSignal) => {
    const loader = Gly.Loader.new(Gio.File.newForPath(path));
    const image = await loader.loadAsync(signal);

    return GlyGtk4.frameGetTexture(await image.nextFrameAsync(signal));
};

export const useTexture = (path: string) => {
    const [loaded, setLoaded] = useState<{
        path: string;
        texture: Gdk.Texture;
    } | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        limit(() => loadTexture(path, controller.signal)).then(
            (texture) => setLoaded({ path, texture }),
            (error: unknown) => {
                if (!controller.signal.aborted) console.error(error);
            },
        );

        return () => controller.abort();
    }, [path]);

    return loaded?.path === path ? loaded.texture : null;
};
```

Pass the texture to a `GtkPicture` as `paintable={useTexture(path)}`. It has the image's full size, about 36 MB for a 12-megapixel photo, for as long as a component or a cache holds it.

### A model of your own

Rows kept outside JavaScript objects, such as millions of values in a typed array, can stay there behind a `Gio.ListModel` of your own, registered as [Implementing an interface](/guide/subclassing#implementing-an-interface) shows. GTK asks the model only for the items around the visible rows, so the list opens in the same time at any size:

<<< @/figures/guide/components-large-list.tsx [src/reading-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-components-large-list-light.png" width="360" height="300" loading="lazy" alt="A window titled Large lists with a Sort button above a list of temperature readings." />
    <img class="result-dark" src="/figures/guide-components-large-list-dark.png" width="360" height="300" loading="lazy" alt="A window titled Large lists with a Sort button above a list of temperature readings." />
    <figcaption>Captured from the <a href="#a-model-of-your-own">sample</a> above, showing the first of a million readings.</figcaption>
</figure>

Your model emits its own `items-changed`. After a re-sort, emit the removal of every row and then the insertion, as `sort` does above. GTK then reads only the rows it shows, and the view starts again at its top with no selection or focus.
