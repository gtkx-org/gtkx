import { type ListItem, type ListSection, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { act, render } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { getSelectionModel } from "./helpers/selection-model.js";

type Rows = { items: ListItem<string>[] } | { sections: ListSection<string, string>[] };

const rowsNamed = (name: string, count: number): ListItem<string>[] =>
    Array.from({ length: count }, (_, index) => ({ id: `${name}${String(index)}`, value: name }));

const renderText = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;

const positionsFrom = (selection: Gtk.SelectionModel): number[] => {
    const bitset = selection.getSelection();

    return Array.from({ length: Number(bitset.getSize()) }, (_, index) => bitset.getNth(index));
};

const renderRows = async (rows: Rows, selectedIds: string[], expandedIds: string[] = []) => {
    const ref = createRef<Gtk.ListView>();
    const onSelectionChanged = vi.fn<(ids: string[]) => void>();

    await render(
        <GtkScrolledWindow minContentHeight={200}>
            <ListView
                ref={ref}
                {...rows}
                renderItem={renderText}
                selectionMode={Gtk.SelectionMode.MULTIPLE}
                selectedIds={selectedIds}
                expandedIds={expandedIds}
                onSelectionChanged={onSelectionChanged}
            />
        </GtkScrolledWindow>,
    );

    return { selection: getSelectionModel(ref), onSelectionChanged };
};

describe("the selected rows of a ListView", () => {
    it.each<[string, number[]]>([
        ["one row", [7]],
        ["every row", Array.from({ length: 100 }, (_, position) => position)],
        ["every other row", Array.from({ length: 50 }, (_, index) => index * 2)],
        ["runs of different lengths", [0, 1, 2, 3, 4, 6, 9, 10, 11, 40, 41, 97, 99]],
    ])("reports %s", async (_name, positions) => {
        const { selection, onSelectionChanged } = await renderRows({ items: rowsNamed("row", 100) }, []);
        const selected = Gtk.Bitset.newEmpty();

        for (const position of positions) {
            selected.add(position);
        }

        await act(() => {
            selection.setSelection(selected, Gtk.Bitset.newRange(0, 100));
        });

        expect(onSelectionChanged.mock.calls).toEqual([[positions.map((position) => `row${String(position)}`)]]);
    });

    it("selects ids of small and large sections given in any order", async () => {
        const sections = [
            { id: "small", value: "Small", data: rowsNamed("s", 2) },
            { id: "large", value: "Large", data: rowsNamed("l", 50) },
            { id: "last", value: "Last", data: rowsNamed("e", 1) },
        ];

        const { selection } = await renderRows({ sections }, ["e0", "l49", "unknown", "l3", "s1", "l0"]);
        expect(positionsFrom(selection)).toEqual([1, 2, 5, 51, 52]);
    });

    it("selects ids of top-level rows and of rows in expanded branches", async () => {
        const items = [
            { id: "a", value: "a", children: rowsNamed("a", 2) },
            { id: "b", value: "b", children: rowsNamed("b", 30) },
            { id: "c", value: "c", children: rowsNamed("c", 2) },
        ];

        const { selection } = await renderRows({ items }, ["c", "b29", "a1", "c0", "b"], ["b", "a"]);
        expect(positionsFrom(selection)).toEqual([2, 3, 33, 34]);
    });
});
