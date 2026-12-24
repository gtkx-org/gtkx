import {
    ColumnView,
    GridView,
    type ItemFactoryRenderArgs,
    type ListItem,
    ListView,
    useFlattenListModel,
    useItemFactory,
    useTreeListModel,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListView, GtkNoSelection, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;
type ViewProps = { items: ListItem<string>[]; onView: (view: View | null) => void };

type Row = ListItem<string>;
type Group = { id: string; value: string; data: Row[] };

const COUNT = 10_000;
const rows = Array.from({ length: COUNT }, (_, index) => ({ id: String(index), value: `Row ${String(index)}` }));
const kept = rows.filter((_, index) => index % 200 === 7);
const renderText = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;
const columns = [{ id: "name", title: "Name", renderCell: renderText }];

/** Groups the rows by their place in the unfiltered list, and leaves out the groups without a row. */
const toGroups = (items: Row[], size: number): Group[] =>
    [...Map.groupBy(items, ({ id }) => `group ${String(Math.floor(Number(id) / size))}`)].map(([id, data]) => ({
        id,
        value: id,
        data,
    }));

const toBranches = (items: Row[]): Row[] =>
    toGroups(items, 200).map(({ id, value, data }) => ({ id, value, children: data }));

const toParent = (row: Row): Row => ({ ...row, children: [{ id: `${row.id} child`, value: `${row.value} child` }] });
const branchIds = toBranches(rows).map(({ id }) => id);
const getId = ({ id }: { id: string }): string => id;
const getData = ({ data }: Group): Row[] => data;
const getChildren = ({ children }: Row): readonly Row[] | null => children ?? null;
const renderRow = ({ item }: ItemFactoryRenderArgs<Row>): ReactNode => <GtkLabel label={item.value} />;

const FlattenedList = ({ items, onView }: ViewProps): ReactNode => {
    const model = useFlattenListModel(toGroups(items, 100), { key: getId, getItems: getData, itemKey: getId });
    const [factory, cells] = useItemFactory(renderRow);

    return (
        <>
            <GtkListView ref={onView} model={<GtkNoSelection model={model} />} factory={factory} />
            {cells}
        </>
    );
};

const TreeList = ({ items, onView }: ViewProps): ReactNode => {
    const model = useTreeListModel(toBranches(items), { key: getId, getChildren, autoexpand: true });
    const [factory, cells] = useItemFactory(renderRow);

    return (
        <>
            <GtkListView ref={onView} model={<GtkNoSelection model={model} />} factory={factory} />
            {cells}
        </>
    );
};

const views: [string, (props: ViewProps) => ReactNode][] = [
    ["ListView", ({ items, onView }) => <ListView ref={onView} items={items} renderItem={renderText} />],
    ["GridView", ({ items, onView }) => <GridView ref={onView} items={items} renderItem={renderText} />],
    ["ColumnView", ({ items, onView }) => <ColumnView ref={onView} items={items} columns={columns} />],
    [
        "ListView with sections",
        ({ items, onView }) => <ListView ref={onView} sections={toGroups(items, 100)} renderItem={renderText} />,
    ],
    [
        "ListView with collapsed branches",
        ({ items, onView }) => <ListView ref={onView} items={items.map(toParent)} renderItem={renderText} />,
    ],
    [
        "ListView with expanded branches",
        ({ items, onView }) => (
            <ListView ref={onView} items={toBranches(items)} expandedIds={branchIds} renderItem={renderText} />
        ),
    ],
    ["GtkListView through useFlattenListModel", FlattenedList],
    ["GtkListView through useTreeListModel", TreeList],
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
            expect(count.binds).toBeLessThanOrEqual(view.getModel()?.getNItems() ?? 0);
            await frames(view, 3);

            count.binds = 0;
            await rerender(page(rows));
            expect(count.binds).toBeLessThan(2000);
        },
    );
});

describe("a ListView of 100 expanded branches", () => {
    const branches = toGroups(rows, 100).map(({ data, ...group }) => ({ ...group, children: data }));
    const ids = branches.map(getId);

    it.each<[string, { items: Row[]; expandedIds: string[] }]>([
        ["a filter leaves its last branch", { items: branches.slice(-1), expandedIds: ids }],
        ["every branch collapses", { items: branches, expandedIds: [] }],
    ])("binds only the rows in view when %s and when the others return", async (_name, change) => {
        const shown: { view: Gtk.ListView | null } = { view: null };
        const page = (props: { items: Row[]; expandedIds: string[] }): ReactNode => (
            <GtkScrolledWindow minContentHeight={400}>
                <ListView
                    ref={(view) => {
                        shown.view = view;
                    }}
                    renderItem={renderText}
                    {...props}
                />
            </GtkScrolledWindow>
        );
        const { rerender } = await render(page({ items: branches, expandedIds: ids }));
        const { view } = shown;

        if (view === null) {
            throw new TypeError("Expected the view to be mounted");
        }

        scrollTo(view, COUNT);
        await frames(view, 3);
        const count = countBinds(view);

        await rerender(page(change));
        expect(count.binds).toBeLessThan(2000);
        await frames(view, 3);

        count.binds = 0;
        await rerender(page({ items: branches, expandedIds: ids }));
        expect(count.binds).toBeLessThan(2000);
    });
});
