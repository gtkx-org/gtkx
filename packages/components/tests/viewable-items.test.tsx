import type { ReactNode } from "react";
import { ColumnView, GridView, type ListItem, type ListSection, ListView, scrollToItem } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel, GtkScrolledWindow, GtkStack, GtkStackPage } from "@gtkx/jsx/gtk";
import { act, render, screen } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { frames, settle } from "./helpers/frames.js";

type Row = ListItem<string>;
type Report = (ids: string[]) => void;

type RowsProps = {
    items: Row[];
    shouldStickToEnd?: boolean;
    onViewableItemsChanged?: Report | null;
    onEndReached?: (() => void) | null;
    onEndReachedThreshold?: number;
    onStartReached?: (() => void) | null;
    onStartReachedThreshold?: number;
};

type Rows = (props: RowsProps) => ReactNode;
type Pages = { first: number; count: number };
type PagedProps = Omit<RowsProps, "items"> & { Rows: Rows; onLoad: (edge: string) => void; limit: number };

const VIEWPORT = 300;
const PAGE = 3;
const shown: { view: Gtk.ListView | null } = { view: null };

const views: [string, Rows][] = [
    ["ListView", (props) => <ListView {...props} renderItem={renderRow} />],
    ["GridView", (props) => <GridView {...props} renderItem={renderRow} minColumns={3} maxColumns={3} />],
    ["ColumnView", (props) => <ColumnView {...props} columns={columns} />],
];

const rowsFrom = (first: number, count: number): Row[] =>
    Array.from({ length: count }, (_, index) => {
        const name = `row ${String(first + index)}`;

        return { id: name, value: name };
    });

const idsFrom = (first: number, count: number): string[] => rowsFrom(first, count).map(({ id }) => id);
const getRowHeight = (name: string): number => 20 + ((Math.abs(Number(name.slice(4))) * 37) % 90);

const renderRow = ({ item }: { item: string }): ReactNode => (
    <GtkLabel label={item} heightRequest={getRowHeight(item)} />
);

const renderHeader = ({ section }: { section: string }): ReactNode => <GtkLabel label={section} heightRequest={50} />;

const columns = [{ id: "name", title: "Name", renderCell: renderRow }];

const Scrolled = ({ height = VIEWPORT, children }: { height?: number; children: ReactNode }): ReactNode => (
    <GtkScrolledWindow name="scrolled" minContentHeight={height} maxContentHeight={height} minContentWidth={300}>
        {children}
    </GtkScrolledWindow>
);

const getWindow = (): Gtk.ScrolledWindow => screen.getByName("scrolled", { as: Gtk.ScrolledWindow });

const change = async (action: () => void): Promise<void> => {
    await act(action);
    await frames(getWindow(), 3);
};

const scroll = (value: number): Promise<void> =>
    change(() => {
        getWindow().getVadjustment().setValue(value);
    });

const isShown = (label: Gtk.Widget): boolean => {
    const list = label.getAncestor(Gtk.ListBase);
    let row = label;

    for (let parent = row.getParent(); parent !== null && parent !== list; parent = row.getParent()) {
        row = parent;
    }

    if (list === null || !label.getMapped()) {
        return false;
    }

    const [, bounds] = row.computeBounds(list);

    return bounds.getY() < list.getHeight() && bounds.getY() + bounds.getHeight() > 0;
};

const getShown = (): string[] =>
    screen
        .getAllByText(/^row -?\d+$/, { as: Gtk.Label })
        .filter(isShown)
        .map((label) => label.getText())
        .toSorted((a, b) => Number(a.slice(4)) - Number(b.slice(4)));

const lastIds = (report: { mock: { lastCall?: [string[]] | undefined } }): string[] | undefined =>
    report.mock.lastCall?.[0];

const Paged = ({ Rows, onLoad, limit, ...rest }: PagedProps): ReactNode => {
    const [{ first, count }, setPages] = useState<Pages>({ first: 0, count: PAGE });

    const load = (edge: "start" | "end") => (): void => {
        onLoad(edge);

        setPages((pages) =>
            pages.count >= limit * PAGE
                ? pages
                : { first: edge === "start" ? pages.first - PAGE : pages.first, count: pages.count + PAGE },
        );
    };

    return (
        <Scrolled>
            <Rows
                {...rest}
                items={rowsFrom(first, count)}
                onEndReached={rest.onEndReached === undefined ? load("end") : rest.onEndReached}
                onStartReached={rest.onStartReached === undefined ? load("start") : rest.onStartReached}
            />
        </Scrolled>
    );
};

const getLeft = (): number => {
    const adjustment = getWindow().getVadjustment();

    return adjustment.getUpper() - adjustment.getPageSize() - adjustment.getValue();
};

describe("onViewableItemsChanged", () => {
    it.each(views)("reports the rows on screen of a %s as it opens and scrolls", async (_name, Rows) => {
        const report = vi.fn<Report>();

        await render(
            <Scrolled>
                <Rows items={rowsFrom(0, 300)} onViewableItemsChanged={report} />
            </Scrolled>,
        );

        await frames(getWindow(), 3);
        expect(report.mock.calls).toEqual([[getShown()]]);

        for (const value of [1500, 1530, 700, 0]) {
            await scroll(value);
            expect(lastIds(report)).toEqual(getShown());
        }

        const reports = report.mock.calls.map(([ids]) => ids.join());
        expect(reports.filter((ids, index) => ids === reports[index - 1])).toEqual([]);
    });

    it.each(views)("reports the rows on screen of a %s as it resizes and its items change", async (_name, Rows) => {
        const report = vi.fn<Report>();

        const show = (items: Row[], height: number): ReactNode => (
            <Scrolled height={height}>
                <Rows items={items} onViewableItemsChanged={report} />
            </Scrolled>
        );

        const items = rowsFrom(0, 300);
        const { rerender } = await render(show(items, VIEWPORT));
        await frames(getWindow(), 3);
        const opened = getShown();
        await rerender(show(items, 150));
        await frames(getWindow(), 3);
        expect(getShown().length).toBeLessThan(opened.length);
        expect(lastIds(report)).toEqual(getShown());
        await rerender(show(items.slice(4), 150));
        await frames(getWindow(), 3);
        expect(getShown()[0]).toBe("row 4");
        expect(lastIds(report)).toEqual(getShown());
        await rerender(show(rowsFrom(0, 2), 150));
        await frames(getWindow(), 3);
        expect(lastIds(report)).toEqual(["row 0", "row 1"]);
        await rerender(show([], 150));
        await frames(getWindow(), 3);
        expect(lastIds(report)).toEqual([]);
    });

    it("leaves out section headers and counts the rows of an expanded tree", async () => {
        const report = vi.fn<Report>();

        const sections: ListSection<string, string>[] = Array.from({ length: 50 }, (_, section) => ({
            id: `section ${String(section)}`,
            value: `Section ${String(section)}`,
            data: rowsFrom(section * 2, 2),
        }));

        const tree = rowsFrom(0, 100).map((row, index) =>
            index === 1 ? { ...row, children: rowsFrom(1000, 3), isExpandable: true } : row,
        );

        const { rerender } = await render(
            <Scrolled>
                <ListView
                    sections={sections}
                    renderHeader={renderHeader}
                    renderItem={renderRow}
                    onViewableItemsChanged={report}
                />
            </Scrolled>,
        );

        await frames(getWindow(), 3);
        await scroll(2020);
        expect(lastIds(report)).toEqual(getShown());

        await rerender(
            <Scrolled>
                <ListView
                    key="tree"
                    items={tree}
                    defaultExpandedIds={["row 1"]}
                    renderItem={renderRow}
                    onViewableItemsChanged={report}
                />
            </Scrolled>,
        );

        await frames(getWindow(), 3);
        expect(lastIds(report)?.slice(0, 6)).toEqual(["row 0", "row 1", ...idsFrom(1000, 3), "row 2"]);
        expect(lastIds(report)?.toSorted()).toEqual(getShown().toSorted());
    });

    it("reports the rows around a section header that GTK keeps while it adds the rows below it", async () => {
        const report = vi.fn<Report>();

        await render(
            <Scrolled>
                <ListView
                    ref={(view) => {
                        shown.view = view;
                    }}
                    sections={Array.from({ length: 6 }, (_, section) => ({
                        id: `section ${String(section)}`,
                        value: `section ${String(section)}`,
                        data: rowsFrom(section * 100, 100),
                    }))}
                    renderItem={renderRow}
                    renderHeader={renderHeader}
                    onViewableItemsChanged={report}
                />
            </Scrolled>,
        );

        await frames(getWindow(), 3);

        for (const first of [100, 200, 300, 400]) {
            for (const [id, align] of [
                [first + 5, "start"],
                [first, "end"],
            ] as const) {
                await change(() => {
                    if (shown.view !== null) {
                        scrollToItem(shown.view, `row ${String(id)}`, { align });
                    }
                });

                expect(lastIds(report)).toEqual(getShown());
            }
        }
    });

    it("reports rows whose content or first cell is empty", async () => {
        const list = vi.fn<Report>();
        const table = vi.fn<Report>();

        const renderEven = ({ item }: { item: string }): ReactNode =>
            Number(item.slice(4)) % 2 === 0 ? <GtkLabel label={item} heightRequest={50} /> : null;

        await render(
            <GtkBox name="views">
                <GtkScrolledWindow minContentHeight={VIEWPORT} maxContentHeight={VIEWPORT}>
                    <ListView items={rowsFrom(1, 6)} renderItem={renderEven} onViewableItemsChanged={list} />
                </GtkScrolledWindow>
                <Scrolled>
                    <ColumnView
                        items={rowsFrom(0, 3)}
                        columns={[{ id: "flag", title: "Flag", renderCell: () => null }, ...columns]}
                        onViewableItemsChanged={table}
                    />
                </Scrolled>
            </GtkBox>,
        );

        await settle(screen.getByName("views"), () => list.mock.calls.length);
        await settle(screen.getByName("views"), () => table.mock.calls.length);
        expect(lastIds(list)).toEqual(idsFrom(1, 6));
        expect(lastIds(table)).toEqual(idsFrom(0, 3));
    });

    it("reports the rows on screen to a handler that arrives later, and to the latest one", async () => {
        const first = vi.fn<Report>();
        const second = vi.fn<Report>();

        const show = (report: Report | null): ReactNode => (
            <Scrolled>
                <ListView items={rowsFrom(0, 300)} renderItem={renderRow} onViewableItemsChanged={report} />
            </Scrolled>
        );

        const { rerender } = await render(show(null));
        await frames(getWindow(), 3);
        await rerender(show(first));
        await frames(getWindow(), 3);
        expect(first.mock.calls).toEqual([[getShown()]]);
        await rerender(show(second));
        await scroll(1000);
        expect(first).toHaveBeenCalledTimes(1);
        expect(lastIds(second)).toEqual(getShown());
    });

    it("reports the rows on screen of a list that scrolls while the user draws a rubberband", async () => {
        const report = vi.fn<Report>();

        await render(
            <Scrolled>
                <ListView
                    ref={(view) => {
                        shown.view = view;
                    }}
                    items={rowsFrom(0, 300)}
                    renderItem={renderRow}
                    selectionMode={Gtk.SelectionMode.MULTIPLE}
                    defaultSelectedIds={[]}
                    enableRubberband
                    onViewableItemsChanged={report}
                />
            </Scrolled>,
        );

        await frames(getWindow(), 3);
        await scroll(1e6);

        const drag = [...(shown.view?.observeControllers() ?? [])].find(
            (controller) => controller instanceof Gtk.GestureDrag,
        );

        await change(() => {
            drag?.emit("drag-begin", 100, 100);
            drag?.emit("drag-update", 50, 50);
        });

        await scroll(getWindow().getVadjustment().getValue() - 1500);
        expect(lastIds(report)).toEqual(getShown());

        await change(() => {
            drag?.emit("drag-end", 50, 50);
        });

        expect(drag).toBeDefined();
    });

    it("reports nothing while the view is hidden", async () => {
        const report = vi.fn<Report>();

        const show = (page: string, count: number): ReactNode => (
            <GtkStack visibleChildName={page}>
                <GtkStackPage name="rows">
                    <Scrolled>
                        <ListView
                            items={rowsFrom(0, count)}
                            renderItem={renderRow}
                            shouldStickToEnd
                            onViewableItemsChanged={report}
                        />
                    </Scrolled>
                </GtkStackPage>
                <GtkStackPage name="other">
                    <GtkLabel name="other">Other</GtkLabel>
                </GtkStackPage>
            </GtkStack>
        );

        const { rerender } = await render(show("other", 50));
        const other = screen.getByName("other");
        await frames(other, 3);
        expect(report).not.toHaveBeenCalled();
        await rerender(show("rows", 50));
        await frames(other, 3);
        expect(report.mock.calls).toEqual([[getShown()]]);
        expect(lastIds(report)?.at(-1)).toBe("row 49");
        await rerender(show("other", 60));
        await frames(other, 3);
        expect(report).toHaveBeenCalledTimes(1);
        await rerender(show("rows", 60));
        await frames(other, 3);
        expect(lastIds(report)?.at(-1)).toBe("row 59");
    });
});

describe("onEndReached and onStartReached", () => {
    it.each(views)("loads pages into a %s until its end is out of reach", async (_name, Rows) => {
        const load = vi.fn<(edge: string) => void>();
        await render(<Paged Rows={Rows} onLoad={load} limit={100} onStartReached={null} />);
        await settle(getWindow(), () => load.mock.calls.length);
        expect(getLeft()).toBeGreaterThan(2 * getWindow().getVadjustment().getPageSize());
        const opened = load.mock.calls.length;
        expect(opened).toBeGreaterThan(1);
        await scroll(20);
        const settled = load.mock.calls.length;
        await scroll(0);
        expect(load).toHaveBeenCalledTimes(settled);
        await scroll(getLeft());
        await frames(getWindow(), 5);
        expect(load.mock.calls.length).toBeGreaterThan(settled);
        expect(getLeft()).toBeGreaterThan(2 * getWindow().getVadjustment().getPageSize());
    });

    it.each(views)("loads older rows above a %s that follows its end", async (_name, Rows) => {
        const load = vi.fn<(edge: string) => void>();

        await render(
            <Paged
                Rows={Rows}
                onLoad={load}
                limit={100}
                shouldStickToEnd
                onEndReached={null}
                onStartReachedThreshold={1}
            />,
        );

        await settle(getWindow(), () => load.mock.calls.length);
        const adjustment = getWindow().getVadjustment();
        expect(adjustment.getValue()).toBeGreaterThan(adjustment.getPageSize());
        const opened = load.mock.calls.length;
        expect(getLeft()).toBeLessThanOrEqual(1);
        await scroll(10);
        await frames(getWindow(), 5);
        expect(load.mock.calls.length).toBeGreaterThan(opened);
        expect(getWindow().getVadjustment().getValue()).toBeGreaterThan(getWindow().getVadjustment().getPageSize());
    });

    it("runs once at an edge, and again after the user has left it", async () => {
        const end = vi.fn();
        const start = vi.fn();

        await render(
            <Scrolled>
                <ListView
                    items={rowsFrom(0, 300)}
                    renderItem={renderRow}
                    onEndReached={end}
                    onEndReachedThreshold={0.5}
                    onStartReached={start}
                    onStartReachedThreshold={0}
                />
            </Scrolled>,
        );

        await frames(getWindow(), 3);
        expect([start.mock.calls.length, end.mock.calls.length]).toEqual([1, 0]);
        await scroll(1e6);
        await scroll(getWindow().getVadjustment().getValue() - 100);
        expect([start.mock.calls.length, end.mock.calls.length]).toEqual([1, 1]);
        await scroll(getWindow().getVadjustment().getValue() - 200);
        await scroll(getWindow().getVadjustment().getValue() + 200);
        expect([start.mock.calls.length, end.mock.calls.length]).toEqual([1, 2]);
        await scroll(0);
        expect([start.mock.calls.length, end.mock.calls.length]).toEqual([2, 2]);
    });

    it("runs again when items replace those of a view at its end, and not while there are none", async () => {
        const end = vi.fn();

        const show = (items: Row[]): ReactNode => (
            <Scrolled>
                <ListView items={items} renderItem={renderRow} onEndReached={end} />
            </Scrolled>
        );

        const { rerender } = await render(show([]));
        await frames(getWindow(), 3);
        expect(end).not.toHaveBeenCalled();
        await rerender(show(rowsFrom(0, 3)));
        await frames(getWindow(), 3);
        expect(end).toHaveBeenCalledTimes(1);
        await rerender(show(rowsFrom(0, 3)));
        await frames(getWindow(), 3);
        expect(end).toHaveBeenCalledTimes(1);
        await rerender(show(rowsFrom(3, 3)));
        await frames(getWindow(), 3);
        expect(end).toHaveBeenCalledTimes(2);
    });

    it.each([
        ["left to right", Gtk.TextDirection.LTR],
        ["right to left", Gtk.TextDirection.RTL],
    ] as const)("follows the edges of a horizontal list that runs from %s", async (_name, direction) => {
        const end = vi.fn();
        const start = vi.fn();
        const report = vi.fn<Report>();

        await render(
            <GtkScrolledWindow name="scrolled" minContentWidth={VIEWPORT} maxContentWidth={VIEWPORT}>
                <ListView
                    ref={(view) => {
                        view?.setDirection(direction);
                        shown.view = view;
                    }}
                    orientation={Gtk.Orientation.HORIZONTAL}
                    items={rowsFrom(0, 100)}
                    renderItem={({ item }) => <GtkLabel label={item} widthRequest={100} />}
                    onEndReached={end}
                    onStartReached={start}
                    onViewableItemsChanged={report}
                />
            </GtkScrolledWindow>,
        );

        await frames(getWindow(), 3);
        expect(lastIds(report)?.[0]).toBe("row 0");
        expect([start.mock.calls.length, end.mock.calls.length]).toEqual([1, 0]);

        await change(() => {
            if (shown.view !== null) {
                scrollToItem(shown.view, "row 99");
            }
        });

        expect(lastIds(report)?.at(-1)).toBe("row 99");
        expect([start.mock.calls.length, end.mock.calls.length]).toEqual([1, 1]);
    });
});
