import {
    ColumnView,
    GridView,
    type ListItem,
    type ListSection,
    ListView,
    useItemFactory,
    useListModel,
    useStickToStart,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkGridView,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
} from "@gtkx/jsx/gtk";
import { flushSync, useAfterLayout } from "@gtkx/react";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useImperativeHandle, useLayoutEffect, useState } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";
import { recordPaints } from "./helpers/paints.js";
import { clickWithPointer } from "./helpers/real-click.js";

type Row = ListItem<string>;
type Rows = { items: Row[] } | { sections: ListSection<string, string>[] };
type ViewProps = { rows: Rows; toEnd?: boolean; toStart?: boolean };
type View = (props: ViewProps) => ReactNode;
type Show = (props: ViewProps) => void;
type ShownProps = { View: View; initial: ViewProps; show: RefObject<Show | null> };
type NativeView = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;
type NativeProps = { rows: Row[]; onRender: (isFollowing: boolean) => void };

const rowsFrom = (first: number, count: number): Row[] =>
    Array.from({ length: count }, (_, index) => {
        const name = `row ${String(first + index)}`;

        return { id: name, value: name };
    });

const getRowHeight = (name: string): number => 20 + ((Number(name.slice(4)) * 37) % 90);

const renderRow = ({ item }: { item: string }): ReactNode => (
    <GtkLabel label={item} heightRequest={getRowHeight(item)} />
);

const renderHeader = ({ section }: { section: string }): ReactNode => <GtkLabel label={section} heightRequest={50} />;

const columns = [{ id: "name", title: "Name", renderCell: renderRow }];

const ListRows: View = ({ rows, toEnd, toStart = true }) => (
    <ListView
        {...("sections" in rows ? { ...rows, renderHeader } : rows)}
        renderItem={renderRow}
        shouldStickToEnd={toEnd}
        shouldStickToStart={toStart}
    />
);

const ColumnRows: View = ({ rows, toEnd, toStart = true }) => (
    <ColumnView
        {...("sections" in rows ? { ...rows, renderHeader } : rows)}
        columns={columns}
        shouldStickToEnd={toEnd}
        shouldStickToStart={toStart}
    />
);

const GridRows: View = ({ rows, toEnd, toStart = true }) => (
    <GridView
        items={"items" in rows ? rows.items : []}
        renderItem={renderRow}
        maxColumns={1}
        shouldStickToEnd={toEnd}
        shouldStickToStart={toStart}
    />
);

const sectionedViews: [string, View][] = [
    ["ListView", ListRows],
    ["ColumnView", ColumnRows],
];

const views: [string, View][] = [...sectionedViews, ["GridView", GridRows]];

const Shown = ({ View, initial, show }: ShownProps): ReactNode => {
    const [props, setProps] = useState(initial);
    useImperativeHandle(show, () => setProps, []);

    return (
        <GtkScrolledWindow name="scrolled" minContentHeight={300} maxContentHeight={300} minContentWidth={200}>
            <View {...props} />
        </GtkScrolledWindow>
    );
};

const renderRows = async (View: View, initial: ViewProps) => {
    const show = createRef<Show>();
    await render(<Shown View={View} initial={initial} show={show} />);
    const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
    const view = window.getChild();
    await frames(window, 3);

    if (!(view instanceof Gtk.ListView || view instanceof Gtk.GridView || view instanceof Gtk.ColumnView)) {
        throw new Error("Expected the scrolled window to hold the view");
    }

    return {
        window,
        view,
        adjustment: window.getVadjustment(),
        show: async (props: ViewProps) => {
            await act(() => {
                show.current?.(props);
            });

            await frames(window, 3);
        },
    };
};

const scrollTo = (view: Gtk.ListView | Gtk.GridView | Gtk.ColumnView, position: number, flags: Gtk.ListScrollFlags) => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(position, null, flags, null);
    } else {
        view.scrollTo(position, flags, null);
    }
};

const OpenedAtRow = ({ View }: { View: View }): ReactNode => {
    const [window, setWindow] = useState<Gtk.ScrolledWindow | null>(null);

    useAfterLayout(window, (scrolled) => {
        const view = scrolled.getChild();

        if (view instanceof Gtk.ListView || view instanceof Gtk.GridView || view instanceof Gtk.ColumnView) {
            scrollTo(view, 60, Gtk.ListScrollFlags.NONE);
        }
    });

    return (
        <GtkScrolledWindow ref={setWindow} name="scrolled" minContentHeight={300} maxContentHeight={300}>
            <View rows={{ items: rowsFrom(0, 100) }} />
        </GtkScrolledWindow>
    );
};

const useNativeRows = (rows: Row[]) => {
    const [view, setView] = useState<NativeView | null>(null);
    const model = useListModel(rows, { key: (row) => row.id });
    const [factory, cells] = useItemFactory<Row>(({ item }) => renderRow({ item: item.value }));

    return { setView, isFollowing: useStickToStart(view), model: <GtkNoSelection model={model} />, factory, cells };
};

const NativeList = ({ rows, onRender }: NativeProps): ReactNode => {
    const { setView, isFollowing, model, factory, cells } = useNativeRows(rows);
    onRender(isFollowing);

    return (
        <>
            <GtkListView ref={setView} model={model} factory={factory} />
            {cells}
        </>
    );
};

const NativeGrid = ({ rows, onRender }: NativeProps): ReactNode => {
    const { setView, isFollowing, model, factory, cells } = useNativeRows(rows);
    onRender(isFollowing);

    return (
        <>
            <GtkGridView ref={setView} model={model} factory={factory} maxColumns={1} />
            {cells}
        </>
    );
};

const NativeColumns = ({ rows, onRender }: NativeProps): ReactNode => {
    const { setView, isFollowing, model, factory, cells } = useNativeRows(rows);
    onRender(isFollowing);

    return (
        <>
            <GtkColumnView ref={setView} model={model}>
                <GtkColumnViewColumn title="Name" factory={factory} />
            </GtkColumnView>
            {cells}
        </>
    );
};

describe("shouldStickToStart", () => {
    it.each(views)("keeps a %s at its start in every frame while items arrive above", async (_name, View) => {
        const { window, adjustment, show } = await renderRows(View, { rows: { items: rowsFrom(1000, 40) } });
        const paints = recordPaints(window, () => adjustment.getValue());

        for (const count of [1, 3, 4, 60, 700]) {
            await show({ rows: { items: rowsFrom(1000 - count, 40 + count) } });
            expect(screen.getByText(`row ${String(1000 - count)}`)).toBeVisible();
        }

        expect(paints.length).toBeGreaterThan(0);
        expect(paints.filter((value) => value !== 0)).toEqual([]);
    });

    it.each(views)("keeps a %s at its start as its rows re-sort and leave", async (_name, View) => {
        const rows = rowsFrom(0, 300);
        const { window, view, adjustment, show } = await renderRows(View, { rows: { items: rows } });

        await act(() => {
            scrollTo(view, 1, Gtk.ListScrollFlags.FOCUS);
        });

        await frames(window, 3);
        const paints = recordPaints(window, () => adjustment.getValue());

        for (const items of [
            rows.toReversed(),
            rows,
            [...rows.slice(1), ...rows.slice(0, 1)],
            [...rows.slice(200), ...rows.slice(0, 200)],
            rows.slice(5),
            [],
            rows,
        ]) {
            await show({ rows: { items } });
            expect(items.length === 0 || screen.queryByText(items[0]?.value ?? "") !== null).toBe(true);
        }

        expect(paints.filter((value) => value !== 0)).toEqual([]);
    });

    it.each(sectionedViews)("shows the first section header of a %s as sections arrive above", async (_name, View) => {
        const sectionsFrom = (first: number): ListSection<string, string>[] =>
            Array.from({ length: 20 - first }, (_, index) => ({
                id: String(first + index),
                value: `section ${String(first + index)}`,
                data: rowsFrom((first + index) * 10, 10),
            }));

        const { window, adjustment, show } = await renderRows(View, { rows: { sections: sectionsFrom(10) } });
        const paints = recordPaints(window, () => adjustment.getValue());

        for (const first of [9, 8, 2, 5]) {
            await show({ rows: { sections: sectionsFrom(first) } });
            expect(screen.getByText(`section ${String(first)}`)).toBeVisible();
        }

        expect(paints.filter((value) => value !== 0)).toEqual([]);
    });

    it.each(views)("lets the user of a %s scroll away, and follows again at its start", async (_name, View) => {
        const { window, adjustment, show } = await renderRows(View, { rows: { items: rowsFrom(1000, 100) } });
        await userEvent.scroll(window, { y: 400 });
        await frames(window, 3);
        const scrolledTo = adjustment.getValue();
        expect(scrolledTo).toBeGreaterThan(200);
        await show({ rows: { items: rowsFrom(990, 110) } });
        expect(adjustment.getValue()).toBeGreaterThan(scrolledTo);
        await userEvent.scroll(window, { y: -100_000 });
        await show({ rows: { items: rowsFrom(980, 120) } });
        expect(adjustment.getValue()).toBe(0);
    });

    it.each(views)("follows a %s again once Home moves the focus to its first row", async (_name, View) => {
        const { window, view, adjustment, show } = await renderRows(View, { rows: { items: rowsFrom(1000, 500) } });

        await act(() => {
            scrollTo(view, 400, Gtk.ListScrollFlags.FOCUS);
        });

        await frames(window, 3);

        await act(() => {
            view.grabFocus();
        });

        await show({ rows: { items: rowsFrom(990, 510) } });
        expect(adjustment.getValue()).toBeGreaterThan(1000);
        await userEvent.keyboard("{Home}");
        await show({ rows: { items: rowsFrom(980, 520) } });
        expect(adjustment.getValue()).toBe(0);
    });

    it.each(views)("shows the row that the app scrolls a %s to as it opens", async (_name, View) => {
        await render(<OpenedAtRow View={View} />);
        const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
        await frames(window, 3);
        expect(screen.getByText("row 60")).toBeVisible();
        expect(window.getVadjustment().getValue()).toBeGreaterThan(1000);
    });

    it.each(views)("opens a %s at the edge it follows as items arrive before its first frame", async (_name, View) => {
        const Opened = ({ toEnd = false }: { toEnd?: boolean }): ReactNode => {
            const [first, setFirst] = useState(1000);
            const [window, setWindow] = useState<Gtk.ScrolledWindow | null>(null);

            useLayoutEffect(() => {
                window?.getFrameClock()?.once("before-paint", () => {
                    flushSync(() => {
                        setFirst(980);
                    });
                });
            }, [window]);

            return (
                <GtkScrolledWindow ref={setWindow} name={toEnd ? "end" : "start"} minContentHeight={300}>
                    <View rows={{ items: rowsFrom(first, 1100 - first) }} toEnd={toEnd} toStart={!toEnd} />
                </GtkScrolledWindow>
            );
        };

        await render(
            <GtkBox homogeneous>
                <Opened />
                <Opened toEnd />
            </GtkBox>,
        );

        const start = screen.getByName("start", { as: Gtk.ScrolledWindow }).getVadjustment();
        const end = screen.getByName("end", { as: Gtk.ScrolledWindow });
        await frames(end, 3);
        expect(screen.getByText("row 980")).toBeVisible();
        expect(start.getValue()).toBe(0);
        const adjustment = end.getVadjustment();
        expect(adjustment.getValue()).toBe(adjustment.getUpper() - adjustment.getPageSize());
    });

    it.each(views)("shows the row that the app scrolls a %s to as items arrive above", async (_name, View) => {
        const { view, adjustment, show } = await renderRows(View, { rows: { items: rowsFrom(1000, 100) } });

        await act(() => {
            scrollTo(view, 60, Gtk.ListScrollFlags.NONE);
        });

        await show({ rows: { items: rowsFrom(990, 110) } });
        expect(screen.getByText("row 1060")).toBeVisible();
        expect(adjustment.getValue()).toBeGreaterThan(1000);
    });

    it.each(views)("follows a %s once turned on, only when it is at its start", async (_name, View) => {
        const { adjustment, show } = await renderRows(View, { rows: { items: rowsFrom(1000, 100) }, toStart: false });
        await show({ rows: { items: rowsFrom(990, 110) }, toStart: false });
        expect(adjustment.getValue()).toBeGreaterThan(100);
        await show({ rows: { items: rowsFrom(990, 110) } });
        await show({ rows: { items: rowsFrom(980, 120) } });
        expect(adjustment.getValue()).toBeGreaterThan(200);
    });

    it.each(views)("moves between the edges of a %s as the props turn", async (_name, View) => {
        const { adjustment, show } = await renderRows(View, { rows: { items: rowsFrom(1000, 100) }, toEnd: true });
        const getEnd = (): number => adjustment.getUpper() - adjustment.getPageSize();
        await show({ rows: { items: rowsFrom(1000, 120) }, toEnd: true });
        expect(getEnd()).toBeGreaterThan(1000);
        expect(adjustment.getValue()).toBe(getEnd());
        await show({ rows: { items: rowsFrom(1000, 120) } });

        await act(() => {
            adjustment.setValue(0);
        });

        await show({ rows: { items: rowsFrom(980, 140) } });
        expect(adjustment.getValue()).toBe(0);
    });

    it.each([
        ["a button", () => userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Share row 1000" }))],
        ["its text", () => clickWithPointer(screen.getByText("Text of row 1000"))],
    ])("keeps a reader in the tall first row of a list who clicks %s", async (_what, click) => {
        const renderPost = ({ item }: { item: string }): ReactNode => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL} heightRequest={2000}>
                <GtkLabel label={`Text of ${item}`} vexpand valign={Gtk.Align.END} />
                <GtkButton label={`Share ${item}`} marginBottom={60} />
            </GtkBox>
        );

        const Feed = ({ first }: { first: number }): ReactNode => (
            <GtkScrolledWindow name="feed" minContentHeight={300} maxContentHeight={300}>
                <ListView items={rowsFrom(first, 1002 - first)} renderItem={renderPost} shouldStickToStart />
            </GtkScrolledWindow>
        );

        const { rerender } = await render(<Feed first={1000} />);
        const window = screen.getByName("feed", { as: Gtk.ScrolledWindow });
        const adjustment = window.getVadjustment();
        await frames(window, 3);

        await act(() => {
            screen
                .getByRole(Gtk.AccessibleRole.LIST, { as: Gtk.ListView })
                .scrollTo(1, Gtk.ListScrollFlags.FOCUS, null);
        });

        await frames(window, 3);

        await act(() => {
            adjustment.setValue(1680);
        });

        await frames(window, 3);
        await click();
        await frames(window, 3);
        expect(Math.abs(adjustment.getValue() - 1680)).toBeLessThanOrEqual(1);
        await rerender(<Feed first={999} />);
        await frames(window, 3);
        expect(adjustment.getValue()).toBeGreaterThan(3000);
    });
});

describe("useStickToStart", () => {
    it.each([
        ["GtkListView", NativeList],
        ["GtkGridView", NativeGrid],
        ["GtkColumnView", NativeColumns],
    ])("keeps a %s at its start and returns whether it follows it", async (_name, View) => {
        const latest = { isFollowing: false };

        const draw = (first: number): ReactNode => (
            <GtkScrolledWindow name="scrolled" minContentHeight={300} maxContentHeight={300}>
                <View
                    rows={rowsFrom(first, 1100 - first)}
                    onRender={(isFollowing) => {
                        latest.isFollowing = isFollowing;
                    }}
                />
            </GtkScrolledWindow>
        );

        const { rerender } = await render(draw(1000));
        const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
        const adjustment = window.getVadjustment();
        await frames(window, 3);
        await rerender(draw(990));
        await frames(window, 3);
        expect(latest.isFollowing).toBe(true);
        expect(adjustment.getValue()).toBe(0);
        await userEvent.scroll(window, { y: 400 });
        await frames(window, 3);
        const scrolledTo = adjustment.getValue();
        await rerender(draw(980));
        await frames(window, 3);
        expect(latest.isFollowing).toBe(false);
        expect(adjustment.getValue()).toBeGreaterThan(scrolledTo);
        await userEvent.scroll(window, { y: -100_000 });
        await rerender(draw(970));
        await frames(window, 3);
        expect(latest.isFollowing).toBe(true);
        expect(adjustment.getValue()).toBe(0);
    });
});
