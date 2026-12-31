import type { ReactNode } from "react";
import {
    ColumnView,
    GridView,
    type ListItem,
    type ListSection,
    ListView,
    type ScrollAlignment,
    scrollToItem,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { act, render, screen } from "@gtkx/testing";
import { expect } from "vitest";
import { frames } from "./frames.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;
type ViewProps = { viewRef: (view: View | null) => void; items: ListItem<number>[]; follows?: boolean };

const VIEWPORT = 300;
const alignments: ScrollAlignment[] = ["start", "center", "end"];

const sectionedViews: [string, (props: ViewProps) => ReactNode][] = [
    [
        "ListView",
        ({ viewRef, items }) => (
            <ListView ref={viewRef} sections={toSections(items)} renderItem={renderRow} renderHeader={renderHeader} />
        ),
    ],
    [
        "ColumnView",
        ({ viewRef, items }) => (
            <ColumnView
                ref={viewRef}
                sections={toSections(items)}
                columns={[{ id: "name", title: "Name", renderCell: renderRow }]}
                renderHeader={renderHeader}
            />
        ),
    ],
];

const rowsUpTo = (count: number): ListItem<number>[] =>
    Array.from({ length: count }, (_, index) => ({ id: `row ${String(index)}`, value: index }));

const getRowHeight = (index: number): number => 20 + ((index * 37) % 90);

const renderRow = ({ item }: { item: number }): ReactNode => (
    <GtkLabel label={`row ${String(item)}`} heightRequest={getRowHeight(item)} />
);

const drawListView = ({ viewRef, items, follows }: ViewProps): ReactNode => (
    <ListView ref={viewRef} items={items} renderItem={renderRow} shouldStickToEnd={follows} />
);

const views: [string, (props: ViewProps) => ReactNode][] = [
    ["ListView", drawListView],
    [
        "GridView",
        ({ viewRef, items, follows }) => (
            <GridView
                ref={viewRef}
                items={items}
                renderItem={renderRow}
                minColumns={3}
                maxColumns={3}
                shouldStickToEnd={follows}
            />
        ),
    ],
    [
        "ColumnView",
        ({ viewRef, items, follows }) => (
            <ColumnView
                ref={viewRef}
                items={items}
                columns={[{ id: "name", title: "Name", renderCell: renderRow }]}
                shouldStickToEnd={follows}
            />
        ),
    ],
];

const toSections = (items: ListItem<number>[]): ListSection<string, number>[] =>
    Array.from({ length: Math.ceil(items.length / 100) }, (_, index) => ({
        id: `section ${String(index)}`,
        value: `section ${String(index)}`,
        data: items.slice(index * 100, (index + 1) * 100),
    }));

const renderHeader = ({ section }: { section: string }): ReactNode => <GtkLabel label={section} heightRequest={50} />;

const getRowPlace = (name: string): { start: number; middle: number; end: number; viewport: number } => {
    let row: Gtk.Widget = screen.getByText(name);
    let list = row.getParent();

    while (list !== null && !(list instanceof Gtk.ListBase)) {
        row = list;
        list = row.getParent();
    }

    if (list === null) {
        throw new Error("Expected the text to be in a list");
    }

    const [, bounds] = row.computeBounds(list);
    const isVertical = list.getOrientation() === Gtk.Orientation.VERTICAL;
    const start = isVertical ? bounds.getY() : bounds.getX();
    const size = isVertical ? bounds.getHeight() : bounds.getWidth();

    return {
        start,
        middle: start + size / 2,
        end: start + size,
        viewport: isVertical ? list.getHeight() : list.getWidth(),
    };
};

const expectAligned = (name: string, align: ScrollAlignment): void => {
    const { start, middle, end, viewport } = getRowPlace(name);

    switch (align) {
        case "start":
            expect(start).toBe(0);
            break;
        case "center":
            expect(Math.abs(middle - viewport / 2)).toBeLessThanOrEqual(1);
            break;
        case "end":
            expect(end).toBe(viewport);
            break;
        case "nearest":
            expect(start).toBeGreaterThanOrEqual(0);
            expect(end).toBeLessThanOrEqual(viewport);
            break;
    }
};

const required = <T,>(value: T | null): T => {
    if (value === null) {
        throw new Error("Expected the component to render its view");
    }

    return value;
};

const renderView = async (
    draw: (props: ViewProps) => ReactNode,
    items: ListItem<number>[],
    { follows = false, areAnimationsEnabled = false } = {},
) => {
    const shown: { view: View | null } = { view: null };

    const viewRef = (view: View | null): void => {
        shown.view = view;
    };

    const drawScrolled = (next: ListItem<number>[]): ReactNode => (
        <GtkScrolledWindow name="scrolled" minContentHeight={VIEWPORT} maxContentHeight={VIEWPORT}>
            {draw({ viewRef, items: next, follows })}
        </GtkScrolledWindow>
    );

    const { rerender } = await render(drawScrolled(items), { areAnimationsEnabled });
    const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
    await frames(window, 3);

    return {
        window,
        view: required(shown.view),
        rerender: async (next: ListItem<number>[]) => {
            await rerender(drawScrolled(next));
            await frames(window, 3);
        },
    };
};

const scrollTo = async (window: Gtk.Widget, view: View, id: string, align?: ScrollAlignment): Promise<void> => {
    await act(() => {
        scrollToItem(view, id, { align });
    });

    await frames(window, 2);
};

export {
    alignments,
    drawListView,
    expectAligned,
    getRowHeight,
    getRowPlace,
    renderRow,
    renderView,
    required,
    rowsUpTo,
    scrollTo,
    sectionedViews,
    type View,
    VIEWPORT,
    views,
};
