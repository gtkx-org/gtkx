import {
    ColumnView,
    findPosition,
    type ListItem,
    ListView,
    type ScrollAlignment,
    scrollToItem,
    type ScrollToItemOptions,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel, GtkListView, GtkNoSelection, GtkScrolledWindow, GtkStringList } from "@gtkx/jsx/gtk";
import { act, render, screen } from "@gtkx/testing";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";
import { recordPaints } from "./helpers/paints.js";
import {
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
    VIEWPORT,
    views,
} from "./helpers/scrolled-views.js";

const Opening = ({ id, align }: { id: string; align: ScrollAlignment }): ReactNode => {
    const [view, setView] = useState<Gtk.ListView | null>(null);

    useLayoutEffect(() => {
        if (view !== null) {
            scrollToItem(view, id, { align });
        }
    }, [view, id, align]);

    return <ListView ref={setView} items={rowsUpTo(500)} renderItem={renderRow} />;
};

describe("scrollToItem", () => {
    it.each(views)("puts the row of an item at a place in the viewport of a %s", async (_name, draw) => {
        const { window, view } = await renderView(draw, rowsUpTo(2000));

        for (const align of alignments) {
            for (const id of ["row 1200", "row 1203", "row 400", "row 1997", "row 1000"]) {
                const isLast = id === "row 1997";
                await scrollTo(window, view, id, align);
                expectAligned(id, isLast ? "nearest" : align);
            }
        }
    });

    it.each(views)("moves a %s once, in a single frame", async (_name, draw) => {
        const { window, view } = await renderView(draw, rowsUpTo(2000));
        const paints = recordPaints(window, () => window.getVadjustment().getValue());

        for (const align of alignments) {
            await scrollTo(window, view, "row 1200", align);
            const shown = window.getVadjustment().getValue();
            expect(shown).toBeGreaterThan(1000);
            await scrollTo(window, view, "row 10", align);
            const values = paints.splice(0);
            expect(new Set(values.filter((value) => value > 1000))).toEqual(new Set([shown]));
        }
    });

    it("scrolls by the least that shows the row by default, and not at all for a row in view", async () => {
        const { window, view } = await renderView(drawListView, rowsUpTo(2000));
        const tallest = "row 1007";
        await scrollTo(window, view, tallest);
        expectAligned(tallest, "nearest");
        expect(getRowPlace(tallest).start).toBeGreaterThan(0);
        await scrollTo(window, view, tallest, "center");
        await scrollTo(window, view, tallest);
        expectAligned(tallest, "center");
        await scrollTo(window, view, "row 500");
        expectAligned("row 500", "start");
    });

    it.each(alignments)("opens a list with the row of an item at its %s", async (align) => {
        await render(
            <GtkScrolledWindow name="scrolled" minContentHeight={VIEWPORT} maxContentHeight={VIEWPORT}>
                <Opening id="row 250" align={align} />
            </GtkScrolledWindow>,
        );

        await frames(screen.getByName("scrolled"), 3);
        expectAligned("row 250", align);
    });

    it("shows the row in a hidden list once the list appears", async () => {
        const shown: { view: Gtk.ListView | null } = { view: null };

        const draw = (isVisible: boolean): ReactNode => (
            <GtkBox name="box" heightRequest={VIEWPORT}>
                <GtkScrolledWindow visible={isVisible} minContentHeight={VIEWPORT} maxContentHeight={VIEWPORT}>
                    <ListView
                        ref={(view) => {
                            shown.view = view;
                        }}
                        items={rowsUpTo(500)}
                        renderItem={renderRow}
                    />
                </GtkScrolledWindow>
            </GtkBox>
        );

        const { rerender } = await render(draw(false));
        const box = screen.getByName("box");
        await scrollTo(box, required(shown.view), "row 300", "center");
        await rerender(draw(true));
        await frames(box, 3);
        expectAligned("row 300", "center");
    });

    it("keeps to the last of the rows it is given in one frame", async () => {
        const { window, view } = await renderView(drawListView, rowsUpTo(2000));

        await act(() => {
            scrollToItem(view, "row 1500", { align: "start" });
            scrollToItem(view, "row 700", { align: "end" });
        });

        await frames(window, 2);
        expectAligned("row 700", "end");
    });

    it("leaves the user free to scroll on after a row that is already in place", async () => {
        const { window, view } = await renderView(drawListView, rowsUpTo(100));
        const adjustment = window.getVadjustment();
        await scrollTo(window, view, "row 50", "start");
        await scrollTo(window, view, "row 50", "start");
        const value = adjustment.getValue();

        await act(() => {
            adjustment.setValue(value + 500);
        });

        await frames(window, 3);
        expect(adjustment.getValue()).toBe(value + 500);
    });

    it.each(views)("shows the row in a %s that follows its end, and lets it go", async (_name, draw) => {
        const { window, view, rerender } = await renderView(draw, rowsUpTo(300), { follows: true });
        const adjustment = window.getVadjustment();
        expect(adjustment.getValue()).toBe(adjustment.getUpper() - adjustment.getPageSize());
        await scrollTo(window, view, "row 150", "start");
        expectAligned("row 150", "start");
        await rerender(rowsUpTo(330));
        expectAligned("row 150", "start");
    });

    it("scrolls on by an offset from the place it aligns the row to", async () => {
        const { window, view } = await renderView(drawListView, rowsUpTo(2000));

        const scrollOn = async (id: string, options: ScrollToItemOptions): Promise<void> => {
            await act(() => {
                scrollToItem(view, id, options);
            });

            await frames(window, 2);
        };

        await scrollOn("row 1200", { align: "start", offset: -40 });
        expect(getRowPlace("row 1200").start).toBe(40);
        await scrollOn("row 1200", { align: "end", offset: 15 });
        expect(getRowPlace("row 1200").end).toBe(VIEWPORT - 15);
        await scrollOn("row 1200", { offset: 15 });
        expect(getRowPlace("row 1200").end).toBe(VIEWPORT - 15);
        await scrollOn("row 400", { offset: -15 });
        expect(getRowPlace("row 400").start).toBe(15);
        const { end } = getRowPlace("row 400");
        await scrollOn("row 400", { align: "start", offset: end - 15 });
        expect(getRowPlace("row 401").start).toBe(0);
    });

    it("puts a row of a sectioned list at the top, and one in a nested row in the middle", async () => {
        const shown: { sectioned: Gtk.ListView | null; tree: Gtk.ListView | null } = { sectioned: null, tree: null };
        const items = rowsUpTo(200);

        await render(
            <GtkBox>
                <GtkScrolledWindow name="scrolled" minContentHeight={VIEWPORT} maxContentHeight={VIEWPORT}>
                    <ListView
                        ref={(view) => {
                            shown.sectioned = view;
                        }}
                        sections={[
                            { id: "a", value: "A", data: items.slice(0, 100) },
                            { id: "b", value: "B", data: items.slice(100) },
                        ]}
                        renderHeader={({ section }) => <GtkLabel label={section} heightRequest={50} />}
                        renderItem={renderRow}
                    />
                </GtkScrolledWindow>
                <GtkScrolledWindow minContentHeight={VIEWPORT} maxContentHeight={VIEWPORT}>
                    <ListView
                        ref={(view) => {
                            shown.tree = view;
                        }}
                        items={Array.from({ length: 20 }, (_, group) => ({
                            id: `group ${String(group)}`,
                            value: 1000 + group,
                            children: rowsUpTo(20).map(({ value }) => ({
                                id: `child ${String(group * 20 + value)}`,
                                value: 2000 + group * 20 + value,
                            })),
                        }))}
                        defaultExpandedIds={["group 3", "group 12"]}
                        renderItem={renderRow}
                    />
                </GtkScrolledWindow>
            </GtkBox>,
        );

        const window = screen.getByName("scrolled");
        await frames(window, 3);
        const sectioned = required(shown.sectioned);
        await scrollTo(window, sectioned, "row 101", "start");
        expectAligned("row 101", "start");
        await scrollTo(window, sectioned, "row 100", "end");
        expectAligned("row 100", "end");
        const tree = required(shown.tree);
        await scrollTo(window, tree, "child 250", "center");
        expectAligned("row 2250", "center");
        const before = tree.getVadjustment()?.getValue();
        expect(findPosition(tree, "child 100")).toBe(Gtk.INVALID_LIST_POSITION);
        await scrollTo(window, tree, "child 100", "start");
        expect(tree.getVadjustment()?.getValue()).toBe(before);
    });

    it.each(sectionedViews)(
        "shows the header of a section with its first item at the top of a %s",
        async (_name, draw) => {
            const { window, view } = await renderView(draw, rowsUpTo(1000));
            await scrollTo(window, view, "row 500", "start");
            expectAligned("section 5", "start");
            expect(getRowPlace("row 500").start).toBe(getRowPlace("section 5").end);
            await scrollTo(window, view, "row 900", "start");
            expectAligned("section 9", "start");
            await scrollTo(window, view, "row 0", "start");
            expect(window.getVadjustment().getValue()).toBe(0);
            await scrollTo(window, view, "row 550", "start");
            expectAligned("row 550", "start");
            await scrollTo(window, view, "row 500", "end");
            expectAligned("row 500", "end");
        },
    );

    it.each([
        ["left to right", Gtk.TextDirection.LTR],
        ["right to left", Gtk.TextDirection.RTL],
    ] as const)("puts a row at the start of a horizontal list that runs from %s", async (_name, direction) => {
        const shown: { view: Gtk.ListView | null } = { view: null };

        await render(
            <GtkScrolledWindow name="scrolled" minContentWidth={VIEWPORT} maxContentWidth={VIEWPORT}>
                <ListView
                    ref={(view) => {
                        view?.setDirection(direction);
                        shown.view = view;
                    }}
                    orientation={Gtk.Orientation.HORIZONTAL}
                    items={rowsUpTo(300)}
                    renderItem={({ item }) => (
                        <GtkLabel label={`row ${String(item)}`} widthRequest={40 + getRowHeight(item)} />
                    )}
                />
            </GtkScrolledWindow>,
        );

        const window = screen.getByName("scrolled");
        await frames(window, 3);
        const isRightToLeft = direction === Gtk.TextDirection.RTL;
        await scrollTo(window, required(shown.view), "row 150", "start");
        expectAligned("row 150", isRightToLeft ? "end" : "start");
        await scrollTo(window, required(shown.view), "row 150", "end");
        expectAligned("row 150", isRightToLeft ? "start" : "end");
        await scrollTo(window, required(shown.view), "row 40", "center");
        expectAligned("row 40", "center");
    });

    it("aligns a row of a ColumnView whose first cell is empty", async () => {
        const shown: { view: Gtk.ColumnView | null } = { view: null };

        await render(
            <GtkScrolledWindow name="scrolled" minContentHeight={VIEWPORT} maxContentHeight={VIEWPORT}>
                <ColumnView
                    ref={(view) => {
                        shown.view = view;
                    }}
                    items={rowsUpTo(300)}
                    columns={[
                        { id: "flag", title: "Flag", renderCell: () => null },
                        { id: "name", title: "Name", renderCell: renderRow },
                    ]}
                />
            </GtkScrolledWindow>,
        );

        const window = screen.getByName("scrolled");
        await frames(window, 3);
        await scrollTo(window, required(shown.view), "row 150", "start");
        expectAligned("row 150", "start");
    });

    const target = "row 200";
    const rows = rowsUpTo(300);
    const added = { id: "new", value: 1000 };
    const moved = { id: target, value: 200 };

    const changes: [string, ListItem<number>[]][] = [
        ["a row arrives above it", [added, ...rows]],
        ["it moves up", rows.toSpliced(200, 1).toSpliced(188, 0, moved)],
        ["it moves far down", rows.toSpliced(200, 1).toSpliced(270, 0, moved)],
        ["the rows above it leave", rows.slice(190)],
    ];

    it.each(views.flatMap(([name, draw]) => changes.map(([change, next]) => [name, change, draw, next] as const)))(
        "puts the row of a %s in its place when %s before the next frame",
        async (_name, _change, draw, next) => {
            const { window, view, rerender } = await renderView(draw, rows);
            const paints = recordPaints(window, () => window.getVadjustment().getValue());

            for (const align of alignments) {
                await rerender(rows);
                await scrollTo(window, view, "row 0", "start");
                paints.length = 0;
                scrollToItem(view, target, { align });
                await rerender(next);
                expectAligned(target, align);
                expect(new Set(paints.filter((value) => value > 0)).size).toBe(1);
            }
        },
    );

    it("throws for a view that no component renders", async () => {
        const shown: { view: Gtk.ListView | null } = { view: null };

        await render(
            <GtkListView
                ref={(view) => {
                    shown.view = view;
                }}
                model={<GtkNoSelection model={<GtkStringList strings={["a"]} />} />}
            />,
        );

        expect(() => scrollToItem(required(shown.view), "a", { align: "start" })).toThrow();
    });
});
