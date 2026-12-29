import type * as Gtk from "@gtkx/gi/gtk";
import { ColumnView, type ListItem } from "@gtkx/components";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { expect, it } from "vitest";
import { frames } from "./helpers/frames.js";
import { unfinalized, watch } from "./helpers/model-release.js";

const createRow = (serial: number): ListItem<number> => ({ id: String(serial), value: serial });
const renderNumber = ({ item }: { item: number }): ReactNode => <GtkLabel label={String(item)} />;

const columns = [{ id: "number", title: "Number", renderCell: renderNumber }];

const watchRow = (view: Gtk.ColumnView | null, position: number): string => {
    const item = view?.getModel()?.getItem(position) ?? null;

    if (item === null) {
        throw new TypeError(`Expected the view to have a row at ${String(position)}`);
    }

    return watch(`row ${String(position)}`, item);
};

it("frees the items of rows that leave a ColumnView while the others are reordered", async () => {
    const view = createRef<Gtk.ColumnView>();

    const page = (items: ListItem<number>[]): ReactNode => (
        <GtkScrolledWindow minContentHeight={300}>
            <ColumnView ref={view} items={items} columns={columns} />
        </GtkScrolledWindow>
    );

    let rows = Array.from({ length: 40 }, (_, serial) => createRow(serial));
    const removed: string[] = [];
    const { container, rerender } = await render(page(rows));

    for (let update = 0; update < 10; update++) {
        removed.push(watchRow(view.current, 0), watchRow(view.current, 1));
        rows = [...rows.slice(12), createRow(40 + 2 * update), createRow(41 + 2 * update), ...rows.slice(2, 12)];
        await rerender(page(rows));
        await frames(container, 1);
    }

    await rerender(page(rows.toReversed()));
    expect(await unfinalized(removed)).toEqual([]);
});
