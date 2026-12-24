import type { ReactNode } from "react";
import { ColumnView, GridView, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { Activity } from "react";
import { expect } from "vitest";

type ModelView = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;
type ViewRef = (view: ModelView | null) => void;
type ViewDraw = (ref: ViewRef) => ReactNode;
type ReleaseCase = [name: string, shown: ViewDraw, hidden?: ViewDraw];

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const finalized = new Set<string>();
const registry = new FinalizationRegistry<string>((name) => {
    finalized.add(name);
});
const serial = { value: 0 };

const items = [
    { id: "alpha", value: "Alpha", children: [{ id: "alpha-child", value: "Alpha child" }] },
    { id: "beta", value: "Beta" },
];
const flatItems = items.map(({ id, value }) => ({ id, value }));
const renderText = ({ item }: { item: string }): ReactNode => <GtkLabel>{item}</GtkLabel>;

const flatList: ViewDraw = (ref) => <ListView ref={ref} items={flatItems} renderItem={renderText} />;

const RELEASE_CASES: ReleaseCase[] = [
    ["a flat ListView", flatList],
    ["a tree ListView", (ref) => <ListView ref={ref} items={items} expandedIds={["alpha"]} renderItem={renderText} />],
    ["a GridView", (ref) => <GridView ref={ref} items={flatItems} renderItem={renderText} />],
    [
        "a ColumnView",
        (ref) => (
            <ColumnView ref={ref} items={flatItems} columns={[{ id: "name", title: "Name", renderCell: renderText }]} />
        ),
    ],
    [
        "a tree ColumnView with a column after the one that has the focus",
        (ref) => (
            <ColumnView
                ref={ref}
                items={items}
                columns={["name", "size"].map((id) => ({ id, title: id, renderCell: renderText }))}
            />
        ),
    ],
    [
        "a ListView an Activity hides before it unmounts",
        (ref) => <Activity mode="visible">{flatList(ref)}</Activity>,
        (ref) => <Activity mode="hidden">{flatList(ref)}</Activity>,
    ],
];

function watch(name: string, object: object): string {
    serial.value += 1;
    const key = `${name} ${String(serial.value)}`;
    registry.register(object, key);

    return key;
}

function watchModels(view: ModelView | null): string[] {
    const selection = view?.getModel();
    const flattened = selection instanceof Gtk.NoSelection ? selection.getModel() : null;

    if (!(flattened instanceof Gtk.FlattenListModel)) {
        throw new TypeError("Expected the view to show a flattened collection model");
    }

    const root = flattened.getModel();
    const group = root?.getItem(0) ?? null;
    const row = flattened.getItem(0);
    const children = row instanceof Gtk.TreeListRow ? row.getChildren() : null;
    const watched = { flattened, root, group, row, children };

    return Object.entries(watched).flatMap(([name, object]) => (object === null ? [] : [watch(name, object)]));
}

async function renderWatched(draw: ViewDraw): Promise<{
    names: string[];
    rerender: (element: ReactNode) => Promise<void>;
}> {
    const shown: { view: ModelView | null } = { view: null };
    const { rerender } = await render(
        draw((view) => {
            shown.view = view;
        }),
    );
    await screen.findAllByText("Alpha");

    return { names: watchModels(shown.view), rerender };
}

async function unfinalized(names: string[]): Promise<string[]> {
    for (let round = 0; round < 20 && names.some((name) => !finalized.has(name)); round++) {
        gc();
        await new Promise((resolve) => setTimeout(resolve, 20));
    }

    return names.filter((name) => !finalized.has(name));
}

/**
 * Mounts a collection view, unmounts it, after hiding it when `hidden` is given, and expects its flattened model,
 * root store, first group, first row and, for a tree, the first row's children to be finalized.
 */
async function expectModelsReleased(shown: ViewDraw, hidden?: ViewDraw): Promise<void> {
    const { names, rerender } = await renderWatched(shown);

    if (hidden !== undefined) {
        await rerender(hidden(() => undefined));
    }

    await rerender(<GtkLabel>Unmounted</GtkLabel>);
    expect(await unfinalized(names)).toEqual([]);
}

export { RELEASE_CASES, expectModelsReleased, unfinalized, watch };
