import type { ReactNode } from "react";
import { ColumnView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { act, getWidgetText, render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type TableProps = { order: string[]; onColumnOrderChanged?: (ids: string[]) => void };

const { COLUMN_HEADER } = Gtk.AccessibleRole;
const items = [{ id: "row", value: "row" }];

const Table = ({ order, onColumnOrderChanged }: TableProps): ReactNode => (
    <ScrollWrapper minContentWidth={500}>
        <ColumnView
            accessibleLabel="Table"
            items={items}
            columns={order.map((id) => ({
                id,
                title: id,
                expand: true,
                renderCell: () => <GtkLabel label={`cell ${id}`} />,
            }))}
            onColumnOrderChanged={onColumnOrderChanged}
        />
    </ScrollWrapper>
);

const getView = (): Gtk.ColumnView => {
    const view = screen.getByLabelText("Table");

    if (!(view instanceof Gtk.ColumnView)) {
        throw new TypeError("The table is not a column view");
    }

    return view;
};

const getOrder = (): string[] =>
    [...getView().getColumns()].map((column) => (column instanceof Gtk.ColumnViewColumn && column.getId()) || "");

const getStart = (title: Gtk.Widget): number => title.computeBounds(getView())[1].getX();

const getTitles = (): (string | null)[] =>
    screen
        .getAllByRole(COLUMN_HEADER)
        .toSorted((a, b) => getStart(a) - getStart(b))
        .map((title) => getWidgetText(within(title).getByRole(Gtk.AccessibleRole.LABEL)));

const dropColumn = async (id: string, index: number): Promise<void> => {
    await act(() => {
        const column = [...getView().getColumns()].find(
            (candidate) => candidate instanceof Gtk.ColumnViewColumn && candidate.getId() === id,
        );

        if (column instanceof Gtk.ColumnViewColumn) {
            getView().insertColumn(index, column);
        }
    });
};

describe("onColumnOrderChanged of a ColumnView", () => {
    const Adopting = ({
        onChanged,
        adopt,
    }: {
        onChanged: (ids: string[]) => void;
        adopt: (ids: string[]) => string[];
    }) => {
        const [order, setOrder] = useState(["a", "b", "c"]);

        return (
            <Table
                order={order}
                onColumnOrderChanged={(ids) => {
                    onChanged(ids);
                    setOrder(adopt(ids));
                }}
            />
        );
    };

    it("reports the new order once when a column is dropped, and keeps an order that the app renders", async () => {
        const onChanged = vi.fn();
        await render(<Adopting onChanged={onChanged} adopt={(ids) => ids} />);
        await dropColumn("a", 2);
        expect(onChanged.mock.calls).toEqual([[["b", "c", "a"]]]);
        expect(getOrder()).toEqual(["b", "c", "a"]);
        await dropColumn("a", 0);
        expect(onChanged.mock.calls.slice(1)).toEqual([[["a", "b", "c"]]]);
        expect(getOrder()).toEqual(["a", "b", "c"]);
    });

    it("shows the order that the app renders instead of the one it was given", async () => {
        const onChanged = vi.fn();
        await render(<Adopting onChanged={onChanged} adopt={(ids) => ["a", ...ids.filter((id) => id !== "a")]} />);
        await dropColumn("c", 0);
        expect(onChanged.mock.calls).toEqual([[["c", "a", "b"]]]);
        expect(getOrder()).toEqual(["a", "c", "b"]);
        await waitFor(() => expect(getTitles()).toEqual(["a", "c", "b"]));
    });

    it("puts back a column when the app keeps its columns", async () => {
        const onChanged = vi.fn();
        await render(<Table order={["a", "b", "c"]} onColumnOrderChanged={onChanged} />);
        await dropColumn("a", 2);
        await waitFor(() => expect(getOrder()).toEqual(["a", "b", "c"]));
        expect(onChanged.mock.calls).toEqual([[["b", "c", "a"]]]);
        await dropColumn("b", 0);
        await waitFor(() => expect(getOrder()).toEqual(["a", "b", "c"]));
        expect(onChanged).toHaveBeenCalledTimes(2);
    });

    it("stays silent about the columns that the app renders and a column dropped in its own place", async () => {
        const onChanged = vi.fn();
        const { rerender } = await render(<Table order={["a", "b", "c"]} onColumnOrderChanged={onChanged} />);
        await rerender(<Table order={["c", "a", "b"]} onColumnOrderChanged={onChanged} />);
        await rerender(<Table order={["b", "d", "c", "a"]} onColumnOrderChanged={onChanged} />);
        await rerender(<Table order={["a", "d"]} onColumnOrderChanged={onChanged} />);
        await dropColumn("a", 0);
        expect(getOrder()).toEqual(["a", "d"]);
        expect(onChanged).not.toHaveBeenCalled();
    });

    it("adds a column in its place after the user moved another one", async () => {
        const { rerender } = await render(<Table order={["a", "b", "c"]} onColumnOrderChanged={vi.fn()} />);
        await dropColumn("a", 2);
        await rerender(<Table order={["b", "c", "a", "d"]} onColumnOrderChanged={vi.fn()} />);
        expect(getOrder()).toEqual(["b", "c", "a", "d"]);
    });

    it("leaves a column where the user drops it without the handler", async () => {
        const { rerender } = await render(<Table order={["a", "b", "c"]} />);
        await dropColumn("a", 2);
        await rerender(<Table order={["a", "b", "c"]} />);
        expect(getOrder()).toEqual(["b", "c", "a"]);
    });

    it.runIf(future.v3UseGlitter)("reports a header that the user drags onto another one", async () => {
        const onChanged = vi.fn();
        await render(<Adopting onChanged={onChanged} adopt={(ids) => ids} />);

        await userEvent.dragAndDrop(
            screen.getByRole(COLUMN_HEADER, { name: "a" }),
            screen.getByRole(COLUMN_HEADER, { name: "c" }),
        );

        expect(onChanged.mock.calls).toEqual([[["b", "c", "a"]]]);
        expect(getOrder()).toEqual(["b", "c", "a"]);
    });

    it.runIf(future.v3UseGlitter)("shows the order that the app renders for a dragged header", async () => {
        const onChanged = vi.fn();
        await render(<Adopting onChanged={onChanged} adopt={(ids) => ids.toReversed()} />);

        await userEvent.dragAndDrop(
            screen.getByRole(COLUMN_HEADER, { name: "a" }),
            screen.getByRole(COLUMN_HEADER, { name: "c" }),
        );

        expect(onChanged.mock.calls).toEqual([[["b", "c", "a"]]]);
        expect(getOrder()).toEqual(["a", "c", "b"]);
        await waitFor(() => expect(getTitles()).toEqual(["a", "c", "b"]));
    });
});
