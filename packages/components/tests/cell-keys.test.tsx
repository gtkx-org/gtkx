import type { ColumnViewColumn, ColumnViewProps, ListItem, ListItemRenderArgs } from "@gtkx/components";
import type { ReactNode } from "react";
import { ColumnView, ListItemFactory, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkLabel,
    GtkNoSelection,
    GtkStringList,
    GtkTreeExpander,
} from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";
import { frames } from "./helpers/frames.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type Column = ColumnViewColumn<string>;

type TableProps = Partial<
    Pick<
        ColumnViewProps<string>,
        | "columns"
        | "defaultExpandedIds"
        | "defaultSelectedIds"
        | "onActivate"
        | "onExpandedChange"
        | "onSelectionChanged"
        | "rowProps"
    >
> & { items?: ListItem<string>[] };

const tree: ListItem<string>[] = [
    { id: "music", value: "Music", children: [{ id: "album", value: "Album" }] },
    { id: "videos", value: "Videos" },
];

const flat: ListItem<string>[] = tree.map(({ id, value }) => ({ id, value }));

const longTree: ListItem<string>[] = Array.from({ length: 1000 }, (_, index) => ({
    id: String(index),
    value: `Folder ${String(index)}`,
    children: [{ id: `${String(index)}/child`, value: "Child" }],
}));

const long: ListItem<string>[] = longTree.map(({ id, value }) => ({ id, value }));
const nameColumn: Column = { id: "name", title: "Name", renderCell: ({ item }) => <GtkLabel label={item} /> };

const sizeColumn: Column = {
    id: "size",
    title: "Size",
    renderCell: ({ item }) => <GtkLabel label={`Size of ${item}`} />,
};

const columns = [nameColumn, sizeColumn];
const focusableColumns = columns.map((column) => ({ ...column, isFocusable: true }));

const drawTable = (props: TableProps): ReactNode => (
    <ScrollWrapper minContentHeight={200} minContentWidth={300}>
        <ColumnView<string> accessibleLabel="Folders" items={flat} columns={columns} {...props} />
    </ScrollWrapper>
);

const drawTree = (
    view: string,
    { items = tree, ...props }: Pick<TableProps, "items" | "defaultExpandedIds" | "onExpandedChange">,
): ReactNode =>
    view === "ListView" ? (
        <ScrollWrapper minContentHeight={200}>
            <ListView<string>
                accessibleLabel="Folders"
                items={items}
                renderItem={({ item }) => <GtkLabel label={item} />}
                {...props}
            />
        </ScrollWrapper>
    ) : (
        drawTable({ items, ...props })
    );

const getFocus = (): Gtk.Widget | null => screen.getByLabelText("Folders").getRoot()?.getFocus() ?? null;

const getFocusedText = (): string | null => {
    for (let widget = getFocus(); widget !== null; widget = widget.getLastChild()) {
        if (widget instanceof Gtk.Label) {
            return widget.getLabel();
        }
    }

    return null;
};

const press = async (keys: string): Promise<void> => {
    const view = screen.getByLabelText("Folders");
    view.grabFocus();
    await userEvent.keyboard(view, keys);
};

const pressMore = (keys: string): Promise<void> => userEvent.keyboard(screen.getByLabelText("Folders"), keys);

describe("the keys of a tree ColumnView", () => {
    it.each(["{Enter}", "{KP_Enter}"])("activates the focused row once with %s", async (key) => {
        const onActivate = vi.fn<(position: number) => void>();
        await render(drawTable({ items: tree, onActivate }));
        await press(`{ArrowDown}${key}`);
        expect(getFocus()).toBeInstanceOf(Gtk.TreeExpander);
        expect(onActivate.mock.calls.map(([position]) => position)).toEqual([1]);
    });

    it("selects the focused row with Space", async () => {
        const onSelectionChanged = vi.fn();
        await render(drawTable({ items: tree, defaultSelectedIds: [], onSelectionChanged }));
        await press("{Control>}{ArrowDown}{/Control}{Space}");
        expect(onSelectionChanged.mock.calls).toEqual([[["videos"]]]);
    });

    it("leaves the keys of the expander to it", async () => {
        const onActivate = vi.fn();
        const onSelectionChanged = vi.fn();
        const onExpandedChange = vi.fn();

        await render(
            drawTable({
                items: tree,
                defaultExpandedIds: [],
                defaultSelectedIds: [],
                onActivate,
                onSelectionChanged,
                onExpandedChange,
            }),
        );

        await press("{Control>}{Space}{/Control}{Shift>}{ArrowLeft}{/Shift}");
        expect(onExpandedChange.mock.calls).toEqual([[["music"]], [[]]]);
        expect(onActivate).not.toHaveBeenCalled();
        expect(onSelectionChanged).not.toHaveBeenCalled();
    });

    it("does not activate a row that rowProps makes inactive", async () => {
        const onActivate = vi.fn();
        await render(drawTable({ items: tree, rowProps: () => ({ isActivatable: false }), onActivate }));
        await press("{Enter}");
        expect(onActivate).not.toHaveBeenCalled();
    });

    it.each(["ColumnView", "ListView"])(
        "keeps the focus on the expander of a row that End jumps to in a %s",
        async (view) => {
            const onExpandedChange = vi.fn();
            await render(drawTree(view, { items: longTree, defaultExpandedIds: [], onExpandedChange }));
            await press("{End}");
            await pressMore("{Control>}{Space}{/Control}");
            expect(getFocus()).toBeInstanceOf(Gtk.TreeExpander);
            expect(onExpandedChange.mock.calls).toEqual([[["999"]]]);
        },
    );

    it.each(["ColumnView", "ListView"])(
        "reach a focused row that moves while it is out of view in a %s",
        async (view) => {
            const { rerender } = await render(drawTree(view, { items: longTree }));
            const list = screen.getByLabelText("Folders");
            await press("{PageDown}".repeat(8));
            const start = longTree.findIndex(({ value }) => value === getFocusedText());
            const end = start - 10;
            const moved = longTree.slice(start, start + 1);
            await act(() => list.getAncestor(Gtk.ScrolledWindow)?.getVadjustment().setValue(0));
            await rerender(drawTree(view, { items: longTree.toSpliced(start, 1).toSpliced(end, 0, ...moved) }));
            await frames(list, 5);
            expect(getFocusedText()).toBe(`Folder ${String(start)}`);
            await pressMore("{ArrowDown}");
            expect(getFocusedText()).toBe(`Folder ${String(end)}`);
        },
    );
});

describe("the focusable cells of a ColumnView", () => {
    it("move the focus with the arrow keys, and keep the column on the way to rows that are not shown", async () => {
        await render(drawTable({ items: long, columns: focusableColumns }));
        await press("{ArrowRight}");
        expect(getFocusedText()).toBe("Folder 0");
        await pressMore("{ArrowRight}");
        expect(getFocusedText()).toBe("Size of Folder 0");
        await pressMore("{ArrowDown}");
        expect(getFocusedText()).toBe("Size of Folder 1");
        await pressMore("{End}");
        expect(getFocusedText()).toBe("Size of Folder 999");
        await pressMore("{ArrowLeft}");
        expect(getFocusedText()).toBe("Folder 999");
        expect(getFocus()?.getAccessibleRole()).toBe(Gtk.AccessibleRole.GRID_CELL);
    });

    it("activate their row with Enter and select it with Space", async () => {
        const onActivate = vi.fn<(position: number) => void>();
        const onSelectionChanged = vi.fn();
        await render(drawTable({ columns: focusableColumns, defaultSelectedIds: [], onActivate, onSelectionChanged }));
        await press("{ArrowRight}{Control>}{ArrowDown}{/Control}{Enter}{Space}");
        expect(onActivate.mock.calls.map(([position]) => position)).toEqual([1]);
        expect(onSelectionChanged.mock.calls).toEqual([[["videos"]]]);
    });

    it("take both keys while no cell shows anything", async () => {
        const onActivate = vi.fn();

        await render(
            drawTable({ columns: [{ ...nameColumn, isFocusable: true, renderCell: () => null }], onActivate }),
        );

        await press("{ArrowRight}{Enter}");
        expect(getFocus()?.getAccessibleRole()).toBe(Gtk.AccessibleRole.GRID_CELL);
        expect(onActivate).toHaveBeenCalledOnce();
    });

    it("take the focus before the tree expander in their column", async () => {
        const onActivate = vi.fn();
        await render(drawTable({ items: tree, columns: focusableColumns, onActivate }));
        await press("{Enter}");
        expect(getFocus()?.getAccessibleRole()).toBe(Gtk.AccessibleRole.GRID_CELL);
        expect(getFocusedText()).toBe("Music");
        expect(onActivate).toHaveBeenCalledOnce();
    });

    it("follow a change of isFocusable", async () => {
        const { rerender } = await render(drawTable({}));
        await press("{ArrowRight}");
        expect(getFocus()?.getAccessibleRole()).toBe(Gtk.AccessibleRole.ROW);
        await rerender(drawTable({ columns: focusableColumns }));
        await press("{ArrowRight}");
        expect(getFocusedText()).toBe("Music");
        await rerender(drawTable({}));
        const cells = screen.getAllByRole(Gtk.AccessibleRole.GRID_CELL);
        expect(cells.filter((cell) => cell.getFocusable())).toEqual([]);
    });
});

describe("a focused widget in a cell of a ColumnView", () => {
    const drawContent = (content: ReactNode, onActivate: () => void): ReactNode =>
        drawTable({ columns: [{ ...nameColumn, renderCell: () => content }], items: flat.slice(0, 1), onActivate });

    it("lets Enter activate the row when it leaves the key alone", async () => {
        const onActivate = vi.fn();
        await render(drawContent(<GtkBox focusable accessibleLabel="Swatch" />, onActivate));
        await userEvent.keyboard(screen.getByLabelText("Swatch"), "{Enter}");
        expect(onActivate).toHaveBeenCalledOnce();
    });

    it("keeps Enter when it takes the key", async () => {
        const onActivate = vi.fn();
        const onClicked = vi.fn();
        await render(drawContent(<GtkButton label="Open" onClicked={onClicked} />, onActivate));
        await userEvent.keyboard(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open" }), "{Enter}");

        await waitFor(() => {
            expect(onClicked).toHaveBeenCalledOnce();
        });

        expect(onActivate).not.toHaveBeenCalled();
    });
});

describe("the cells of a ListItemFactory in a GtkColumnView", () => {
    type CellProps = { isFocusable?: boolean; accessibleLabel?: string };

    const drawCells = (
        rowProps: (args: ListItemRenderArgs<Gtk.StringObject>) => CellProps,
        onActivate?: () => void,
    ): ReactNode => (
        <GtkColumnView
            accessibleLabel="Folders"
            onActivate={onActivate}
            model={<GtkNoSelection model={<GtkStringList strings={["Music", "Videos"]} />} />}
        >
            <GtkColumnViewColumn
                title="Name"
                factory={
                    <ListItemFactory
                        itemClass={Gtk.StringObject}
                        rowProps={rowProps}
                        renderItem={({ item }) => <GtkLabel label={item.getString()} />}
                    />
                }
            />
        </GtkColumnView>
    );

    const cellFocusables = (): boolean[] =>
        screen.getAllByRole(Gtk.AccessibleRole.GRID_CELL).map((cell) => cell.getFocusable());

    it("take the focus and the keys when rowProps makes them focusable", async () => {
        const onActivate = vi.fn();
        await render(drawCells(() => ({ isFocusable: true }), onActivate));
        await press("{ArrowRight}{Enter}");
        expect(getFocus()?.getAccessibleRole()).toBe(Gtk.AccessibleRole.GRID_CELL);
        expect(onActivate).toHaveBeenCalledOnce();
    });

    it("are focusable only while rowProps says so", async () => {
        const { rerender } = await render(drawCells(({ item }) => ({ isFocusable: item.getString() === "Videos" })));
        expect(cellFocusables()).toEqual([false, true]);
        await rerender(drawCells(() => ({ accessibleLabel: "Folder" })));
        expect(cellFocusables()).toEqual([false, false]);
    });

    it("pass Enter from a GtkTreeExpander to the row", async () => {
        const onActivate = vi.fn();
        const model = Gtk.TreeListModel.new(Gtk.StringList.new(["Music"]), false, false, () => null);

        await render(
            <GtkColumnView accessibleLabel="Folders" onActivate={onActivate} model={<GtkNoSelection model={model} />}>
                <GtkColumnViewColumn
                    title="Name"
                    factory={
                        <ListItemFactory
                            itemClass={Gtk.TreeListRow}
                            renderItem={({ item }) => (
                                <GtkTreeExpander listRow={item} accessibleLabel="Expander">
                                    <GtkLabel label="Music" />
                                </GtkTreeExpander>
                            )}
                        />
                    }
                />
            </GtkColumnView>,
        );

        await userEvent.keyboard(screen.getByLabelText("Expander"), "{Enter}");
        expect(getFocus()).toBeInstanceOf(Gtk.TreeExpander);
        expect(onActivate).toHaveBeenCalledOnce();
    });
});
