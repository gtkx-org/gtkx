import type { ReactNode } from "react";
import {
    ColumnView,
    type ColumnViewColumn,
    type FocusedCell,
    type ListItem,
    scrollToItem,
    type ScrollToItemOptions,
} from "@gtkx/components";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkEntry, GtkEventControllerKey, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { frames } from "./helpers/frames.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type TableProps = {
    items: ListItem<string>[];
    columns: ColumnViewColumn<string>[];
    onFocusedCellChanged?: (cell: FocusedCell | null) => void;
};

const toItems = (ids: string[]): ListItem<string>[] => ids.map((id) => ({ id, value: id }));

const cities = toItems(["Oslo", "Rome", "Turin"]);

const column = (id: string, extra?: Partial<ColumnViewColumn<string>>): ColumnViewColumn<string> => ({
    id,
    title: id,
    isFocusable: true,
    renderCell: ({ item }) => <GtkLabel label={`${id} of ${item}`} />,
    ...extra,
});

const columns = [column("name"), column("size"), column("note")];

const Table = ({ items, columns: shown, onFocusedCellChanged }: TableProps): ReactNode => (
    <GtkBox>
        <ScrollWrapper minContentWidth={400}>
            <ColumnView
                accessibleLabel="Cities"
                items={items}
                columns={shown}
                onFocusedCellChanged={onFocusedCellChanged}
            />
        </ScrollWrapper>
        <GtkButton label="After" />
    </GtkBox>
);

const getView = (): Gtk.ColumnView => {
    const view = screen.getByLabelText("Cities");

    if (!(view instanceof Gtk.ColumnView)) {
        throw new TypeError("The table is not a column view");
    }

    return view;
};

const focusCell = async (itemId: string, focusColumn: string, options?: ScrollToItemOptions): Promise<void> => {
    await act(() => {
        scrollToItem(getView(), itemId, { ...options, focusColumn });
    });

    await frames(getView(), 2);
};

describe("scrollToItem with focusColumn", () => {
    it("focuses the cell of the column", async () => {
        await render(<Table items={cities} columns={columns} />);
        await focusCell("Rome", "size");
        expect(screen.getByText("size of Rome").getParent()).toHaveFocus();
    });

    it("focuses the row when the cells of the column cannot take the focus", async () => {
        await render(<Table items={cities} columns={[column("name"), column("size", { isFocusable: false })]} />);
        await focusCell("Rome", "size");
        expect(screen.getByText("size of Rome").getParent()?.getParent()).toHaveFocus();
    });

    it.each([false, true])("brings a cell far away on the screen, animated: %s", async (isAnimated) => {
        const items = toItems(Array.from({ length: 500 }, (_, index) => `city ${String(index)}`));
        const wide = Array.from({ length: 12 }, (_, index) => column(`column ${String(index)}`, { fixedWidth: 150 }));
        await render(<Table items={items} columns={wide} />);
        await focusCell("city 400", "column 11", { align: "center", isAnimated });
        const cell = await screen.findByText("column 11 of city 400");
        await waitFor(() => expect(cell.getParent()).toHaveFocus());
        const [, bounds] = cell.computeBounds(getView());
        expect(bounds.getX()).toBeGreaterThanOrEqual(0);
        expect(bounds.getX() + bounds.getWidth()).toBeLessThanOrEqual(getView().getWidth());
        expect(bounds.getY()).toBeGreaterThan(0);
        expect(bounds.getY() + bounds.getHeight()).toBeLessThanOrEqual(getView().getHeight());
    });

    it("leaves the focus where it is without a column", async () => {
        await render(<Table items={cities} columns={columns} />);
        await focusCell("Oslo", "name");

        await act(() => {
            scrollToItem(getView(), "Turin");
        });

        await frames(getView(), 2);
        expect(screen.getByText("name of Oslo").getParent()).toHaveFocus();
    });
});

describe("onFocusedCellChanged of a ColumnView", () => {
    it("reports each cell that the arrow keys reach, and null outside the cells", async () => {
        const onChanged = vi.fn();
        await render(<Table items={cities} columns={columns} onFocusedCellChanged={onChanged} />);
        await focusCell("Oslo", "name");
        expect(onChanged.mock.calls).toEqual([[{ itemId: "Oslo", columnId: "name" }]]);
        await userEvent.keyboard(screen.getByText("name of Oslo"), "{ArrowRight}");
        await userEvent.keyboard(screen.getByText("size of Oslo"), "{ArrowDown}");

        expect(onChanged.mock.calls.slice(1)).toEqual([
            [{ itemId: "Oslo", columnId: "size" }],
            [{ itemId: "Rome", columnId: "size" }],
        ]);

        await act(() => {
            screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "After" }).grabFocus();
        });

        expect(onChanged.mock.calls.slice(3)).toEqual([[null]]);
    });

    it("follows the focused item through a new order, and reports the cell that takes over when it goes", async () => {
        const onChanged = vi.fn();

        const draw = (ids: string[]): ReactNode => (
            <Table items={toItems(ids)} columns={columns} onFocusedCellChanged={onChanged} />
        );

        const { rerender } = await render(draw(["Oslo", "Rome", "Turin"]));
        await focusCell("Rome", "note");
        await rerender(draw(["Rome", "Turin", "Oslo"]));
        await rerender(draw(["Turin", "Paris", "Rome", "Oslo"]));
        expect(onChanged.mock.calls).toEqual([[{ itemId: "Rome", columnId: "note" }]]);
        await rerender(draw(["Turin", "Paris", "Oslo"]));
        expect(onChanged.mock.calls.slice(1)).toEqual([[{ itemId: "Oslo", columnId: "note" }]]);
    });

    it("tells the columns apart after one was hidden, shown again and moved", async () => {
        const onChanged = vi.fn();

        const draw = (shown: ColumnViewColumn<string>[]): ReactNode => (
            <Table items={cities} columns={shown} onFocusedCellChanged={onChanged} />
        );

        const { rerender } = await render(draw(columns));
        await rerender(draw([column("name", { visible: false }), column("size"), column("note")]));
        await rerender(draw([column("name"), column("size"), column("note")]));
        await rerender(draw([column("note"), column("name"), column("size")]));

        for (const id of ["name", "size", "note"]) {
            await focusCell("Rome", id);
            expect(onChanged).toHaveBeenLastCalledWith({ itemId: "Rome", columnId: id });
        }
    });

    it("reports a cell without content", async () => {
        const onChanged = vi.fn();
        const blank = [column("name"), column("size", { renderCell: () => null }), column("note")];
        await render(<Table items={cities} columns={blank} onFocusedCellChanged={onChanged} />);
        await focusCell("Rome", "size");
        expect(onChanged.mock.calls).toEqual([[{ itemId: "Rome", columnId: "size" }]]);
    });

    it("lets F2 edit the current cell, and gives the focus back to it afterwards", async () => {
        const Sheet = (): ReactNode => {
            const [current, setCurrent] = useState<FocusedCell | null>(null);
            const [edited, setEdited] = useState<FocusedCell | null>(null);
            const [view, setView] = useState<Gtk.ColumnView | null>(null);

            return (
                <ScrollWrapper minContentWidth={400}>
                    <ColumnView
                        ref={setView}
                        accessibleLabel="Cities"
                        items={cities}
                        columns={["name", "size"].map((id) =>
                            column(id, {
                                renderCell: ({ item }) =>
                                    edited?.itemId === item && edited.columnId === id ? (
                                        <GtkEntry
                                            accessibleLabel="Editor"
                                            ref={(entry) => {
                                                entry?.grabFocus();
                                            }}
                                            onActivate={() => {
                                                setEdited(null);

                                                if (view !== null) {
                                                    scrollToItem(view, item, { focusColumn: id });
                                                }
                                            }}
                                        />
                                    ) : (
                                        <GtkLabel label={`${id} of ${item}`} />
                                    ),
                            }),
                        )}
                        onFocusedCellChanged={setCurrent}
                        controllers={
                            <GtkEventControllerKey
                                onKeyPressed={(keyval) => {
                                    if (keyval !== Gdk.KEY_F2) {
                                        return false;
                                    }

                                    setEdited(current);

                                    return true;
                                }}
                            />
                        }
                    />
                </ScrollWrapper>
            );
        };

        await render(<Sheet />);
        await focusCell("Oslo", "name");
        await userEvent.keyboard(screen.getByText("name of Oslo"), "{ArrowRight}");
        await userEvent.keyboard(screen.getByText("size of Oslo"), "{ArrowDown}");
        await userEvent.keyboard(screen.getByText("size of Rome"), "{F2}");
        const editor = await screen.findByLabelText("Editor");
        expect(screen.queryByText("size of Rome")).toBeNull();
        expect(screen.getByText("name of Rome")).toBeVisible();
        await userEvent.keyboard(editor, "{Enter}");
        await waitFor(() => expect(screen.getByText("size of Rome").getParent()).toHaveFocus());
    });
});
