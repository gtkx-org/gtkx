import { ColumnView, type ListItem, type ListSection, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkScrolledWindow, GtkStack, GtkStackPage } from "@gtkx/jsx/gtk";
import { useAfterLayout } from "@gtkx/react";
import { render, screen, userEvent } from "@gtkx/testing";
import { type ReactNode, useState } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type SectionedView = Gtk.ListView | Gtk.ColumnView;
type Rows = { items: ListItem<string>[] } | { sections: ListSection<string, string>[]; hasHeaders?: boolean };
type ViewProps = { rows: Rows; viewRef?: (view: SectionedView | null) => void; follows?: boolean };
type View = (props: ViewProps) => ReactNode;
type OpenedAtRowProps = { View: View; rows: Rows; row: number; pass?: number };

const ROW_HEIGHT = 40;
const VIEW_HEIGHT = 300;

const views: [string, View][] = [
    [
        "ListView",
        ({ rows, viewRef, follows = false }) =>
            "sections" in rows ? (
                <ListView
                    ref={viewRef}
                    sections={rows.sections}
                    renderHeader={rows.hasHeaders === false ? null : renderHeader}
                    renderItem={renderRow}
                    shouldStickToEnd={follows}
                />
            ) : (
                <ListView ref={viewRef} {...rows} renderItem={renderRow} shouldStickToEnd={follows} />
            ),
    ],
    [
        "ColumnView",
        ({ rows, viewRef, follows = false }) =>
            "sections" in rows ? (
                <ColumnView
                    ref={viewRef}
                    sections={rows.sections}
                    renderHeader={rows.hasHeaders === false ? null : renderHeader}
                    columns={columns}
                    shouldStickToEnd={follows}
                />
            ) : (
                <ColumnView ref={viewRef} {...rows} columns={columns} shouldStickToEnd={follows} />
            ),
    ],
];

const changes: [string, (sections: ListSection<string, string>[]) => Rows][] = [
    ["sections replace its items", (sections) => ({ items: flatten(sections) })],
    ["renderHeader arrives after its sections", (sections) => ({ sections, hasHeaders: false })],
];

const createSections = (size: number): ListSection<string, string>[] =>
    Array.from({ length: 80 / size }, (_, section) => ({
        id: `section ${String(section)}`,
        value: `Section ${String(section)}`,
        data: Array.from({ length: size }, (_, index) => {
            const row = `Row ${String(section * size + index)}`;

            return { id: row, value: row };
        }),
    }));

const longSections = createSections(40);
const shortSections = createSections(2);
const fittingSections = shortSections.slice(0, 2);

const flatten = (sections: ListSection<string, string>[]): ListItem<string>[] => sections.flatMap(({ data }) => data);
const renderRow = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} heightRequest={ROW_HEIGHT} />;

const renderHeader = ({ section }: { section: string }): ReactNode => (
    <GtkLabel label={section} heightRequest={ROW_HEIGHT} />
);

const columns = [{ id: "text", title: "Text", renderCell: renderRow }];

const scrollTo = (view: SectionedView, position: number): void => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(position, null, Gtk.ListScrollFlags.NONE, null);
    } else {
        view.scrollTo(position, Gtk.ListScrollFlags.NONE, null);
    }
};

const draw = (View: View, rows: Rows, follows = false): ReactNode => (
    <GtkScrolledWindow name="rows" minContentHeight={VIEW_HEIGHT} maxContentHeight={VIEW_HEIGHT}>
        <View rows={rows} follows={follows} />
    </GtkScrolledWindow>
);

const OpenedAtRow = ({ View, rows, row, pass = 1 }: OpenedAtRowProps): ReactNode => {
    const [view, setView] = useState<SectionedView | null>(null);

    useAfterLayout(view, (list) => {
        if (pass === 1) {
            scrollTo(list, row);
        } else {
            list.getNative()
                ?.getSurface()
                ?.once("layout", () => {
                    scrollTo(list, row);
                })
                .requestLayout();
        }
    });

    return (
        <GtkScrolledWindow name="rows" minContentHeight={VIEW_HEIGHT} maxContentHeight={VIEW_HEIGHT}>
            <View rows={rows} viewRef={setView} />
        </GtkScrolledWindow>
    );
};

const scrolled = (): Gtk.ScrolledWindow => screen.getByName("rows", { as: Gtk.ScrolledWindow });
const offset = (): number => scrolled().getVadjustment().getValue();

const isShown = (text: string): boolean => {
    const label = screen.queryByText(text);

    if (label === null || !label.getMapped()) {
        return false;
    }

    const top = label.computeBounds(scrolled())[1].getY();

    return top >= 0 && top < VIEW_HEIGHT;
};

describe.each(views)("%s with sections", (_name, View) => {
    describe.each(changes)("when %s", (_change, before) => {
        it.each([
            ["long", longSections],
            ["short", shortSections],
        ])("shows the first header of %s sections", async (_size, sections) => {
            const { rerender } = await render(draw(View, before(sections)));
            await frames(scrolled(), 3);
            await rerender(draw(View, { sections }));
            await frames(scrolled(), 3);
            expect(offset()).toBe(0);
            expect(isShown("Section 0")).toBe(true);
        });

        it("shows its first header after the user clicked a row in view", async () => {
            const { rerender } = await render(draw(View, before(shortSections)));
            await frames(scrolled(), 3);
            await userEvent.click(screen.getByText("Row 3"));
            await frames(scrolled(), 3);
            await rerender(draw(View, { sections: shortSections }));
            await frames(scrolled(), 3);
            expect(offset()).toBe(0);
            expect(isShown("Section 0")).toBe(true);
        });

        it("keeps its place after the user scrolled", async () => {
            const { rerender } = await render(draw(View, before(longSections)));
            await frames(scrolled(), 3);
            scrolled().getVadjustment().setValue(1000);
            await frames(scrolled(), 3);
            await rerender(draw(View, { sections: longSections }));
            await frames(scrolled(), 3);
            expect(offset()).toBeGreaterThan(500);
        });

        it.each([
            ["overflow", longSections, "Row 79"],
            ["fit", fittingSections, "Row 3"],
        ])("stays at its end when it follows rows that %s it", async (_fit, sections, last) => {
            const { rerender } = await render(draw(View, before(sections), true));
            await frames(scrolled(), 3);
            await rerender(draw(View, { sections }, true));
            await frames(scrolled(), 3);
            const adjustment = scrolled().getVadjustment();
            expect(offset()).toBeGreaterThan(0);
            expect(offset()).toBe(adjustment.getUpper() - adjustment.getPageSize());
            expect(isShown(last)).toBe(true);
        });
    });

    it.each([
        [20, 1],
        [70, 1],
        [70, 2],
    ])("opens at row %i when the app scrolls to it in layout pass %i of its first frame", async (row, pass) => {
        await render(<OpenedAtRow View={View} rows={{ sections: longSections }} row={row} pass={pass} />);
        await frames(scrolled(), 3);
        expect(isShown(`Row ${String(row)}`)).toBe(true);
    });

    it("opens at the row the app scrolls to when its sections arrive before it is shown", async () => {
        const drawPages = (rows: Rows, page: string): ReactNode => (
            <GtkStack visibleChildName={page}>
                <GtkStackPage name="empty">
                    <GtkLabel label="Loading" />
                </GtkStackPage>
                <GtkStackPage name="list">
                    <OpenedAtRow View={View} rows={rows} row={70} />
                </GtkStackPage>
            </GtkStack>
        );

        const { rerender } = await render(drawPages({ sections: [] }, "empty"));
        await rerender(drawPages({ sections: longSections }, "empty"));
        await rerender(drawPages({ sections: longSections }, "list"));
        await frames(scrolled(), 3);
        expect(isShown("Row 70")).toBe(true);
    });
});
