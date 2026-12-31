import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GListStore } from "@gtkx/jsx/gio";
import {
    GtkAnyFilter,
    GtkCustomFilter,
    GtkCustomSorter,
    GtkEveryFilter,
    GtkFileDialog,
    GtkFileFilter,
    GtkFilterListModel,
    GtkListView,
    GtkMultiSorter,
    GtkSingleSelection,
    GtkSortListModel,
    GtkStringFilter,
} from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { createRef, type ReactNode, type Ref, type RefObject } from "react";
import { describe, expect, it } from "vitest";

const byString = Gtk.PropertyExpression.new(Gtk.StringObject, null, "string");

const text = (item: GObject.Object | null): string =>
    item instanceof Gtk.StringObject ? (item.getString() ?? "") : "";

const compareText = (a: string, b: string): number => Number(a > b) - Number(a < b);

const getItems = (model: Gio.ListModel | null): (GObject.Object | null)[] =>
    Array.from({ length: model?.getNItems() ?? 0 }, (_, position) => model?.getItem(position) ?? null);

const getStrings = (model: Gio.ListModel | null): string[] => getItems(model).map(text);

const fileFilterNames = (model: Gio.ListModel | null): (string | null)[] =>
    getItems(model).map((item) => (item instanceof Gtk.FileFilter ? item.getName() : null));

const atRoot = (element: ReactNode): ReactNode => createPortal(element, rootElement);

describe("custom filter and sorter functions", () => {
    const words = Gtk.StringList.new(["delta", "alpha", ".hidden", "charlie", "bravo"]);

    const sortedWords = (model: Ref<Gtk.SortListModel>, showHidden: boolean, descending: boolean) =>
        atRoot(
            <GtkSortListModel
                ref={model}
                sorter={<GtkCustomSorter sortFunc={(a, b) => (descending ? -1 : 1) * compareText(text(a), text(b))} />}
                model={
                    <GtkFilterListModel
                        filter={<GtkCustomFilter filterFunc={(item) => showHidden || !text(item).startsWith(".")} />}
                        model={words}
                    />
                }
            />,
        );

    it("filters and sorts with functions that follow React state", async () => {
        const model = createRef<Gtk.SortListModel>();
        const { rerender } = await render(sortedWords(model, false, false));
        expect(getStrings(model.current)).toEqual(["alpha", "bravo", "charlie", "delta"]);
        await rerender(sortedWords(model, true, true));
        expect(getStrings(model.current)).toEqual(["delta", "charlie", "bravo", "alpha", ".hidden"]);
    });

    it("lets every item through in model order once the functions are removed", async () => {
        const model = createRef<Gtk.SortListModel>();
        const { rerender } = await render(sortedWords(model, false, true));

        await rerender(
            atRoot(
                <GtkSortListModel
                    ref={model}
                    sorter={<GtkCustomSorter />}
                    model={<GtkFilterListModel filter={<GtkCustomFilter />} model={words} />}
                />,
            ),
        );

        expect(getStrings(model.current)).toEqual(["delta", "alpha", ".hidden", "charlie", "bravo"]);
    });

    it("never lists an item that neither the removed filter nor the one in its place lets through", async () => {
        const model = createRef<Gtk.FilterListModel>();

        const filtered = (key: string) =>
            atRoot(
                <GtkFilterListModel
                    ref={model}
                    model={words}
                    filter={<GtkCustomFilter key={key} filterFunc={(item) => !text(item).startsWith(".")} />}
                />,
            );

        const { rerender } = await render(filtered("first"));
        const listed: string[][] = [];

        model.current?.on("items-changed", () => {
            listed.push(getStrings(model.current));
        });

        await rerender(filtered("second"));
        expect(listed.flat()).not.toContain(".hidden");
        expect(getStrings(model.current)).toEqual(["delta", "alpha", "charlie", "bravo"]);
    });
});

describe("filters and sorters composed from children", () => {
    const words = Gtk.StringList.new(["amber", "basalt", "cobalt", "dune"]);

    it("filters by any of several string filters", async () => {
        const model = { current: null as Gtk.FilterListModel | null };

        await render(
            atRoot(
                <GtkFilterListModel
                    ref={(self) => {
                        model.current = self;
                    }}
                    model={words}
                    filter={
                        <GtkAnyFilter>
                            <GtkStringFilter expression={byString} search="amb" />
                            <GtkStringFilter expression={byString} search="dun" />
                        </GtkAnyFilter>
                    }
                />,
            ),
        );

        expect(model.current?.getNItems()).toBe(2);
    });

    it("filters by every child filter as their props and the children change", async () => {
        const model = createRef<Gtk.FilterListModel>();

        const filtered = (searches: string[]) =>
            atRoot(
                <GtkFilterListModel
                    ref={model}
                    model={words}
                    filter={
                        <GtkEveryFilter>
                            {searches.map((search, index) => (
                                <GtkStringFilter key={index} expression={byString} search={search} />
                            ))}
                        </GtkEveryFilter>
                    }
                />,
            );

        const { rerender } = await render(filtered(["a", "t"]));
        expect(getStrings(model.current)).toEqual(["basalt", "cobalt"]);
        await rerender(filtered(["a", "m"]));
        expect(getStrings(model.current)).toEqual(["amber"]);
        await rerender(filtered(["a"]));
        expect(getStrings(model.current)).toEqual(["amber", "basalt", "cobalt"]);
    });

    it("sorts by its child sorters in JSX order through insertion, moves and removal", async () => {
        const lengths = Gtk.StringList.new(["dd", "a", "ccc", "bb", "e"]);
        const model = createRef<Gtk.SortListModel>();
        const multi = createRef<Gtk.MultiSorter>();
        const byLength = createRef<Gtk.CustomSorter>();
        const byTextDescending = createRef<Gtk.CustomSorter>();

        const sorters = {
            length: (
                <GtkCustomSorter key="length" ref={byLength} sortFunc={(a, b) => text(a).length - text(b).length} />
            ),
            descending: (
                <GtkCustomSorter
                    key="descending"
                    ref={byTextDescending}
                    sortFunc={(a, b) => compareText(text(b), text(a))}
                />
            ),
        };

        const refs = { length: byLength, descending: byTextDescending };

        const sorterOrder = () =>
            getItems(multi.current).map((item) => Object.entries(refs).find(([, ref]) => ref.current === item)?.[0]);

        const sorted = (order: (keyof typeof sorters)[]) =>
            atRoot(
                <GtkSortListModel
                    ref={model}
                    model={lengths}
                    sorter={<GtkMultiSorter ref={multi}>{order.map((name) => sorters[name])}</GtkMultiSorter>}
                />,
            );

        const { rerender } = await render(sorted(["descending"]));
        expect(getStrings(model.current)).toEqual(["e", "dd", "ccc", "bb", "a"]);
        await rerender(sorted(["length", "descending"]));
        expect(sorterOrder()).toEqual(["length", "descending"]);
        expect(getStrings(model.current)).toEqual(["e", "a", "dd", "bb", "ccc"]);
        await rerender(sorted(["descending", "length"]));
        expect(sorterOrder()).toEqual(["descending", "length"]);
        expect(getStrings(model.current)).toEqual(["e", "dd", "ccc", "bb", "a"]);
        await rerender(sorted(["length"]));
        expect(sorterOrder()).toEqual(["length"]);
    });
});

describe("a list store composed from children", () => {
    const fileFilterStore = (store: Ref<Gio.ListStore>, names: string[]) => (
        <GListStore ref={store} itemType={Gtk.FileFilter.prototype.__type__}>
            {names.map((name) => (
                <GtkFileFilter key={name} name={name} />
            ))}
        </GListStore>
    );

    const fileFilters = (store: Ref<Gio.ListStore>, names: string[]) => atRoot(fileFilterStore(store, names));

    it("holds its children in JSX order through insertion, moves and removal", async () => {
        const store = createRef<Gio.ListStore>();
        const { rerender } = await render(fileFilters(store, ["Audio", "Video"]));
        expect(fileFilterNames(store.current)).toEqual(["Audio", "Video"]);
        await rerender(fileFilters(store, ["Audio", "Images", "Video"]));
        expect(fileFilterNames(store.current)).toEqual(["Audio", "Images", "Video"]);
        await rerender(fileFilters(store, ["Video", "Audio", "Images"]));
        expect(fileFilterNames(store.current)).toEqual(["Video", "Audio", "Images"]);
        await rerender(fileFilters(store, ["Video", "Images"]));
        expect(fileFilterNames(store.current)).toEqual(["Video", "Images"]);
    });

    const selectedFilters = (selection: Ref<Gtk.SingleSelection>, store: Ref<Gio.ListStore>, names: string[]) => (
        <GtkListView model={<GtkSingleSelection ref={selection} model={fileFilterStore(store, names)} />} />
    );

    const selectedName = (selection: RefObject<Gtk.SingleSelection | null>): string | null => {
        const item = selection.current?.getSelectedItem();

        return item instanceof Gtk.FileFilter ? item.getName() : null;
    };

    const watchChanges = (store: Gio.ListStore | null): number[][] => {
        const changes: number[][] = [];
        store?.connect("items-changed", (...change) => changes.push(change));

        return changes;
    };

    it.each([
        { change: "the last item comes first", next: ["Video", "Audio", "Images"], reported: [[0, 3, 3]] },
        { change: "the first item goes last", next: ["Images", "Video", "Audio"], reported: [[0, 3, 3]] },
        { change: "an item after it moves", next: ["Audio", "Video", "Images"], reported: [[1, 2, 2]] },
        {
            change: "items move, come and go at once",
            next: ["Fonts", "Video", "Audio", "Archives"],
            reported: [
                [0, 0, 1],
                [1, 3, 3],
            ],
        },
    ])("keeps the selected item when $change", async ({ next, reported }) => {
        const selection = createRef<Gtk.SingleSelection>();
        const store = createRef<Gio.ListStore>();
        const { rerender } = await render(selectedFilters(selection, store, ["Audio", "Images", "Video"]));
        expect(selectedName(selection)).toBe("Audio");
        const changes = watchChanges(store.current);
        await rerender(selectedFilters(selection, store, next));
        expect(fileFilterNames(store.current)).toEqual(next);
        expect(selectedName(selection)).toBe("Audio");
        expect(changes).toEqual(reported);
    });

    it("reports only the items that come and go when the others keep their order", async () => {
        const store = createRef<Gio.ListStore>();
        const { rerender } = await render(fileFilters(store, ["Audio", "Images", "Video", "Fonts"]));
        const changes = watchChanges(store.current);
        await rerender(fileFilters(store, ["Images", "Archives", "Video", "Fonts", "Themes"]));
        expect(fileFilterNames(store.current)).toEqual(["Images", "Archives", "Video", "Fonts", "Themes"]);

        expect(changes).toEqual([
            [0, 1, 0],
            [1, 0, 1],
            [4, 0, 1],
        ]);
    });

    it("keeps the items the app adds to it through renders", async () => {
        const store = createRef<Gio.ListStore>();
        const { rerender } = await render(fileFilters(store, ["Audio", "Images"]));
        store.current?.append(new Gtk.FileFilter({ name: "Own" }));
        await rerender(fileFilters(store, ["Images", "Video", "Audio"]));
        expect(fileFilterNames(store.current)).toEqual(["Images", "Video", "Audio", "Own"]);
        await rerender(fileFilters(store, ["Video"]));
        expect(fileFilterNames(store.current)).toEqual(["Video", "Own"]);
    });

    it("empties at once when it is removed", async () => {
        const ref = createRef<Gio.ListStore>();
        const { rerender } = await render(fileFilters(ref, ["Audio", "Images", "Video"]));
        const store = ref.current;
        const changes = watchChanges(store);
        await rerender(null);
        expect(fileFilterNames(store)).toEqual([]);
        expect(changes).toEqual([[0, 3, 0]]);
    });

    it("gives a file dialog filters built from file filter elements", async () => {
        const dialog = createRef<Gtk.FileDialog>();

        await render(
            atRoot(
                <GtkFileDialog
                    ref={dialog}
                    filters={
                        <GListStore itemType={Gtk.FileFilter.prototype.__type__}>
                            <GtkFileFilter name="Images" mimeTypes={["image/*"]} />
                            <GtkFileFilter name="All Files" patterns={["*"]} />
                        </GListStore>
                    }
                />,
            ),
        );

        expect(fileFilterNames(dialog.current?.getFilters() ?? null)).toEqual(["Images", "All Files"]);
    });
});
