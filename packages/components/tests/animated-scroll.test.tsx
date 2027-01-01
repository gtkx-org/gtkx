import type { ReactNode } from "react";
import { findFirstViewableItem, type ListItem, scrollToItem, type ScrollToItemOptions } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { act, render, screen } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";
import { recordPaints } from "./helpers/paints.js";
import {
    alignments,
    drawListView,
    expectAligned,
    renderView,
    required,
    rowsUpTo,
    sectionedViews,
    type View,
    VIEWPORT,
    views,
} from "./helpers/scrolled-views.js";

const ANIMATED = { areAnimationsEnabled: true };
const FRAMES_PAST_ANIMATION = 60;
const added = { id: "new", value: 5000 };

const animateTo = async (view: View, id: string, options?: ScrollToItemOptions): Promise<void> => {
    await act(() => {
        scrollToItem(view, id, { ...options, isAnimated: true });
    });
};

const startAnimation = (window: Gtk.ScrolledWindow, view: View, id: string): Promise<void> =>
    new Promise((resolve) => {
        const clock = required(window.getFrameClock());
        const value = window.getVadjustment().getValue();

        const onAfterPaint = (): void => {
            if (window.getVadjustment().getValue() !== value) {
                clock.off("after-paint", onAfterPaint);
                resolve();
            }
        };

        clock.on("after-paint", onAfterPaint);
        scrollToItem(view, id, { align: "start", isAnimated: true });
    });

const arrival = async (view: View, expectArrival: () => void): Promise<void> => {
    for (let frame = 0; frame < FRAMES_PAST_ANIMATION; frame++) {
        try {
            expectArrival();

            return;
        } catch {
            await frames(view, 1);
        }
    }

    expectArrival();
};

const findPlace = (view: View): number | null => {
    const place = view.getMapped() ? findFirstViewableItem(view) : null;

    return place === null ? null : Number(place.id.slice("row ".length)) + place.offset / 1000;
};

const recordPlaces = (window: Gtk.Widget, view: View): (() => number[]) => {
    const places = recordPaints(window, () => findPlace(view));

    return () => places.splice(0).filter((place) => place !== null);
};

describe("scrollToItem with isAnimated", () => {
    it.each([...views, ...sectionedViews])("shows the rows of a %s pass by on the way", async (_name, draw) => {
        const { window, view } = await renderView(draw, rowsUpTo(1000), ANIMATED);
        const takePlaces = recordPlaces(window, view);

        for (const align of alignments) {
            for (const id of ["row 701", "row 101", "row 109"]) {
                await frames(window, 2);
                takePlaces();
                const start = required(findPlace(view));
                await animateTo(view, id, { align });
                await arrival(view, () => expectAligned(id, align));
                const end = required(findPlace(view));
                const places = [start, ...takePlaces(), end];
                expect(places.filter((place) => place !== start && place !== end)).not.toEqual([]);
                expect(places).toEqual(places.toSorted((a, b) => (end > start ? a - b : b - a)));
            }
        }
    });

    it("scrolls by the least that shows the row by default, and not at all for a row in view", async () => {
        const { window, view } = await renderView(drawListView, rowsUpTo(1000), ANIMATED);
        await animateTo(view, "row 500");
        await arrival(view, () => expectAligned("row 500", "end"));
        const takePlaces = recordPlaces(window, view);
        await animateTo(view, "row 499");
        await frames(window, 30);
        expect(new Set(takePlaces()).size).toBe(1);
        await animateTo(view, "row 200");
        await arrival(view, () => expectAligned("row 200", "start"));
    });

    it.each(sectionedViews)("ends at the header of a section for its first row in a %s", async (_name, draw) => {
        const { view } = await renderView(draw, rowsUpTo(1000), ANIMATED);
        await animateTo(view, "row 700", { align: "start" });
        await arrival(view, () => expectAligned("section 7", "start"));
        await animateTo(view, "row 200", { align: "start" });
        await arrival(view, () => expectAligned("section 2", "start"));
        await animateTo(view, "row 201", { align: "start", offset: 9 });
        await arrival(view, () => expect(findFirstViewableItem(view)).toEqual({ id: "row 201", offset: 9 }));
    });

    it("jumps to the row when animations are off", async () => {
        const { window, view } = await renderView(drawListView, rowsUpTo(1000));
        const takePlaces = recordPlaces(window, view);
        await animateTo(view, "row 700", { align: "start" });
        await frames(window, 3);
        expect(new Set(takePlaces().filter((place) => place > 0))).toEqual(new Set([700]));
    });

    it("lets the user take over while it runs", async () => {
        const { window, view } = await renderView(drawListView, rowsUpTo(1000), ANIMATED);
        const adjustment = window.getVadjustment();
        await startAnimation(window, view, "row 700");
        adjustment.setValue(300);
        await frames(window, 30);
        expect(adjustment.getValue()).toBeLessThan(1000);
    });

    it("gives way to a later call", async () => {
        const { window, view } = await renderView(drawListView, rowsUpTo(1000), ANIMATED);
        await startAnimation(window, view, "row 700");
        scrollToItem(view, "row 40", { align: "start" });
        await frames(window, 30);
        expectAligned("row 40", "start");
    });

    const rows = rowsUpTo(1000);
    const target = { id: "row 700", value: 700 };

    const changes: [string, ListItem<number>[]][] = [
        ["rows arrive above it", [added, ...rows]],
        ["it moves to the start", [added, target, ...rows.toSpliced(700, 1)]],
        ["it moves to the end", [...rows.toSpliced(700, 1), target, ...rowsUpTo(1100).slice(1000)]],
    ];

    it.each(views.flatMap(([name, draw]) => changes.map(([change, next]) => [name, change, draw, next] as const)))(
        "ends at the row of a %s when %s while it runs",
        async (_name, _change, draw, next) => {
            const { window, view, rerender } = await renderView(draw, rows, { ...ANIMATED, follows: true });
            await startAnimation(window, view, "row 700");
            await rerender(next);
            await arrival(view, () => expectAligned("row 700", next[1] === target ? "nearest" : "start"));
        },
    );

    it("ends at the row when the view is hidden while it runs", async () => {
        const shown: { view: View | null } = { view: null };

        const viewRef = (view: View | null): void => {
            shown.view = view;
        };

        const draw = (isVisible: boolean): ReactNode => (
            <GtkBox name="box" heightRequest={VIEWPORT}>
                <GtkScrolledWindow
                    name="scrolled"
                    visible={isVisible}
                    minContentHeight={VIEWPORT}
                    maxContentHeight={VIEWPORT}
                >
                    {drawListView({ viewRef, items: rows })}
                </GtkScrolledWindow>
            </GtkBox>
        );

        const { rerender } = await render(draw(true), ANIMATED);
        const box = screen.getByName("box");
        const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
        await frames(box, 3);
        const view = required(shown.view);
        await startAnimation(window, view, "row 700");
        await rerender(draw(false));
        await rerender(draw(true));
        await arrival(view, () => expectAligned("row 700", "start"));
    });
});
