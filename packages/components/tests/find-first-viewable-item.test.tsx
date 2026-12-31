import { findFirstViewableItem, type ItemPlace, ListView, scrollToItem } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListView, GtkNoSelection, GtkScrolledWindow, GtkStringList } from "@gtkx/jsx/gtk";
import { act, cleanup, render, screen } from "@gtkx/testing";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";
import { recordPaints } from "./helpers/paints.js";
import {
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
} from "./helpers/scrolled-views.js";

const scrollBy = async (window: Gtk.ScrolledWindow, distance: number): Promise<void> => {
    const adjustment = window.getVadjustment();

    await act(() => {
        adjustment.setValue(adjustment.getValue() + distance);
    });

    await frames(window, 3);
};

const reopenAt = async (view: View, { id, offset }: ItemPlace): Promise<void> => {
    await act(() => {
        scrollToItem(view, id, { align: "start", offset });
    });

    await frames(view, 2);
};

describe("findFirstViewableItem", () => {
    it.each([...views, ...sectionedViews])("reopens a %s where it was", async (_name, draw) => {
        const items = rowsUpTo(1000);

        for (const distance of [0, 1, 17, 40, 77, 131]) {
            const { window, view } = await renderView(draw, items);
            await scrollTo(window, view, "row 700", "start");
            await scrollBy(window, distance);
            const place = required(findFirstViewableItem(view));
            const { start } = getRowPlace("row 702");
            await cleanup();
            const reopened = await renderView(draw, items);
            const paints = recordPaints(reopened.window, () => reopened.window.getVadjustment().getValue());
            await reopenAt(reopened.view, place);
            expect(getRowPlace("row 702").start).toBe(start);
            expect(new Set(paints.filter((value) => value > 0)).size).toBe(1);
            expect(findFirstViewableItem(reopened.view)).toEqual(place);
            await cleanup();
        }
    });

    it("opens a list in its first frame where it was when it unmounted", async () => {
        const kept: { place: ItemPlace | null } = { place: null };

        const Reopening = (): ReactNode => {
            const [view, setView] = useState<Gtk.ListView | null>(null);

            useLayoutEffect(() => {
                if (view === null) {
                    return;
                }

                if (kept.place !== null) {
                    scrollToItem(view, kept.place.id, { align: "start", offset: kept.place.offset });
                }

                return () => {
                    kept.place = findFirstViewableItem(view);
                };
            }, [view]);

            return <ListView ref={setView} items={rowsUpTo(1000)} renderItem={renderRow} />;
        };

        const draw = (isOpen: boolean): ReactNode => (
            <GtkScrolledWindow name="scrolled" minContentHeight={VIEWPORT} maxContentHeight={VIEWPORT}>
                {isOpen ? <Reopening /> : null}
            </GtkScrolledWindow>
        );

        kept.place = { id: "row 700", offset: 77 };
        const { rerender } = await render(draw(true));
        const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
        await frames(window, 3);
        const { start } = getRowPlace("row 700");
        expect(start).toBe(-77);
        await rerender(draw(false));
        expect(kept.place).toEqual({ id: "row 700", offset: 77 });
        const paints = recordPaints(window, () => screen.queryByText("row 700") !== null);
        await rerender(draw(true));
        await frames(window, 3);
        expect(getRowPlace("row 700").start).toBe(start);
        expect(new Set(paints.slice(paints.indexOf(true)))).toEqual(new Set([true]));
    });

    it("counts how far a row is scrolled past the top, from its header for the first of a section", async () => {
        const [[, draw]] = sectionedViews as [(typeof sectionedViews)[0]];
        const { window, view } = await renderView(draw, rowsUpTo(1000));
        expect(findFirstViewableItem(view)).toEqual({ id: "row 0", offset: 0 });
        await scrollTo(window, view, "row 501", "start");
        expect(findFirstViewableItem(view)).toEqual({ id: "row 501", offset: 0 });
        await scrollBy(window, 7);
        expect(findFirstViewableItem(view)).toEqual({ id: "row 501", offset: 7 });
        await scrollTo(window, view, "row 500", "start");
        await scrollBy(window, 7);
        expect(findFirstViewableItem(view)).toEqual({ id: "row 500", offset: 7 });
        const { end } = getRowPlace("section 5");
        await scrollBy(window, end + 20);
        expect(findFirstViewableItem(view)).toEqual({ id: "row 500", offset: end + 27 });
    });

    it("reopens a horizontal list that runs from right to left", async () => {
        const shown: { view: Gtk.ListView | null } = { view: null };

        await render(
            <GtkScrolledWindow name="scrolled" minContentWidth={VIEWPORT} maxContentWidth={VIEWPORT}>
                <ListView
                    ref={(view) => {
                        view?.setDirection(Gtk.TextDirection.RTL);
                        shown.view = view;
                    }}
                    orientation={Gtk.Orientation.HORIZONTAL}
                    items={rowsUpTo(300)}
                    renderItem={({ item }): ReactNode => <GtkLabel label={`row ${String(item)}`} widthRequest={90} />}
                />
            </GtkScrolledWindow>,
        );

        await frames(screen.getByName("scrolled"), 3);
        const view = required(shown.view);
        await reopenAt(view, { id: "row 150", offset: 30 });
        expect(getRowPlace("row 150").end).toBe(getRowPlace("row 150").viewport + 30);
        expect(findFirstViewableItem(view)).toEqual({ id: "row 150", offset: 30 });
    });

    it("returns null for a view with no items", async () => {
        const [[, draw]] = views as [(typeof views)[0]];
        const { view } = await renderView(draw, []);
        expect(findFirstViewableItem(view)).toBeNull();
    });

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

        expect(() => findFirstViewableItem(required(shown.view))).toThrow();
    });
});
