import { ColumnView, GridView, type ListItem, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;
type ViewProps = { items: ListItem<string>[]; onView: (view: View | null) => void };

const COUNT = 10_000;
const rows = Array.from({ length: COUNT }, (_, index) => ({ id: String(index), value: `Row ${String(index)}` }));
const kept = rows.filter((_, index) => index % 200 === 7);
const renderText = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;
const columns = [{ id: "name", title: "Name", renderCell: renderText }];

const views: [string, (props: ViewProps) => ReactNode][] = [
    ["ListView", ({ items, onView }) => <ListView ref={onView} items={items} renderItem={renderText} />],
    ["GridView", ({ items, onView }) => <GridView ref={onView} items={items} renderItem={renderText} />],
    ["ColumnView", ({ items, onView }) => <ColumnView ref={onView} items={items} columns={columns} />],
];

const findFactory = (view: View): Gtk.ListItemFactory | null => {
    if (!(view instanceof Gtk.ColumnView)) {
        return view.getFactory();
    }

    const column = view.getColumns().getItem(0);

    return column instanceof Gtk.ColumnViewColumn ? column.getFactory() : null;
};

const countBinds = (view: View): { binds: number } => {
    const factory = findFactory(view);

    if (!(factory instanceof Gtk.SignalListItemFactory)) {
        throw new TypeError("Expected the view to render its rows with a signal factory");
    }

    const count = { binds: 0 };
    factory.connect("bind", () => {
        count.binds += 1;
    });

    return count;
};

const scrollTo = (view: View, position: number): void => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(position, null, Gtk.ListScrollFlags.NONE, null);
    } else {
        view.scrollTo(position, Gtk.ListScrollFlags.NONE, null);
    }
};

describe.each(views)("a %s of 10,000 rows", (_name, View) => {
    it.each([
        ["start", 0],
        ["middle", COUNT / 2],
        ["end", COUNT - 1],
    ])(
        "binds only the rows around the %s when a filter leaves few rows and when it is cleared",
        async (_at, position) => {
            const shown: { view: View | null } = { view: null };
            const page = (items: ListItem<string>[]): ReactNode => (
                <GtkScrolledWindow minContentHeight={400}>
                    <View
                        items={items}
                        onView={(view) => {
                            shown.view = view;
                        }}
                    />
                </GtkScrolledWindow>
            );
            const { rerender } = await render(page(rows));
            const { view } = shown;

            if (view === null) {
                throw new TypeError("Expected the view to be mounted");
            }

            scrollTo(view, position);
            await frames(view, 3);
            const count = countBinds(view);

            await rerender(page(kept));
            expect(count.binds).toBeLessThanOrEqual(kept.length);
            await frames(view, 3);

            count.binds = 0;
            await rerender(page(rows));
            expect(count.binds).toBeLessThan(2000);
        },
    );
});
