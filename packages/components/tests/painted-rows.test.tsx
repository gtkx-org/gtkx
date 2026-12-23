import { ColumnView, GridView, type ListItem, ListItemFactory, ListView, useItemFactory } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkGridView,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { useProperty } from "@gtkx/react";
import { render, screen } from "@gtkx/testing";
import { type ReactNode, useState } from "react";
import { expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

const messages = Array.from({ length: 2000 }, (_, index) => `message ${String(index)}`);
const items: ListItem<string>[] = messages.map((message) => ({ id: message, value: message }));
const strings = <GtkNoSelection model={<GtkStringList strings={messages} />} />;

const renderMessage = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} heightRequest={40} />;
const renderString = ({ item }: { item: Gtk.StringObject }): ReactNode => renderMessage({ item: item.getString() });

const HookList = (): ReactNode => {
    const [factory, cells] = useItemFactory(renderString, { itemClass: Gtk.StringObject });

    return (
        <>
            <GtkListView name="view" model={strings} factory={factory} />
            {cells}
        </>
    );
};

const views: [name: string, view: ReactNode][] = [
    ["ListView", <ListView key="list" name="view" items={items} renderItem={renderMessage} />],
    [
        "ListView that recycles its cells",
        <ListView key="recycled" name="view" items={items} renderItem={renderMessage} shouldRecycle />,
    ],
    ["GridView", <GridView key="grid" name="view" items={items} renderItem={renderMessage} maxColumns={1} />],
    [
        "ColumnView",
        <ColumnView
            key="column"
            name="view"
            items={items}
            columns={[{ id: "text", title: "Text", renderCell: renderMessage, expand: true }]}
        />,
    ],
    ["GtkListView with useItemFactory", <HookList key="hook" />],
    [
        "GtkGridView with ListItemFactory",
        <GtkGridView
            key="factory"
            name="view"
            model={strings}
            maxColumns={1}
            factory={<ListItemFactory itemClass={Gtk.StringObject} renderItem={renderString} />}
        />,
    ],
];

const isView = (widget: Gtk.Widget): widget is View =>
    widget instanceof Gtk.ListView || widget instanceof Gtk.GridView || widget instanceof Gtk.ColumnView;

const findView = (): View => {
    const view = screen.getByName("view");

    if (!isView(view)) {
        throw new TypeError("Expected a list view");
    }

    return view;
};

const scrollTo = (view: View, position: number): void => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(position, null, Gtk.ListScrollFlags.NONE, null);
    } else {
        view.scrollTo(position, Gtk.ListScrollFlags.NONE, null);
    }
};

/** Runs `act` within a frame of the widget, and returns what `read` returns once that frame is painted. */
const paintedAfter = <T,>(widget: Gtk.Widget, act: () => void, read: () => T): Promise<T> =>
    new Promise((resolve) => {
        widget.addTickCallback((_widget, clock) => {
            clock.once("after-paint", () => {
                resolve(read());
            });
            act();

            return false;
        });
    });

const readLastRow = (view: View): string | null => {
    const label = view.pick(view.getWidth() / 2, view.getHeight() - 20, Gtk.PickFlags.DEFAULT);

    return label instanceof Gtk.Label ? label.getLabel() : null;
};

it.each(views)("paints the row that a %s scrolls to in the frame that scrolls", async (_name, view) => {
    await render(<GtkScrolledWindow minContentHeight={200}>{view}</GtkScrolledWindow>);
    const list = findView();
    await frames(list, 2);
    const painted: (string | null)[] = [];

    for (const position of [500, 1200, 1999]) {
        painted.push(
            await paintedAfter(
                list,
                () => {
                    scrollTo(list, position);
                },
                () => readLastRow(list),
            ),
        );
    }

    expect(painted).toEqual(["message 500", "message 1200", "message 1999"]);
});

const ScrollReader = (): ReactNode => {
    const [adjustment, setAdjustment] = useState<Gtk.Adjustment | null>(null);
    const value = useProperty(adjustment, "value") ?? 0;

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkLabel name="value" label={String(value)} />
            <GtkScrolledWindow
                ref={(window) => {
                    setAdjustment(window?.getVadjustment() ?? null);
                }}
                minContentHeight={200}
            >
                <ListView name="view" items={items} renderItem={renderMessage} />
            </GtkScrolledWindow>
        </GtkBox>
    );
};

it("commits the other updates of a frame with the cells that GTK binds in it", async () => {
    await render(<ScrollReader />);
    const list = findView();
    const label = screen.getByName("value", { as: Gtk.Label });
    await frames(list, 2);

    const [shown, value] = await paintedAfter(
        list,
        () => {
            scrollTo(list, 1200);
        },
        () => [label.getLabel(), list.getVadjustment()?.getValue()],
    );

    expect(value).toBeGreaterThan(0);
    expect(shown).toBe(String(value));
});
