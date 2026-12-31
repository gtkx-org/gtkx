import type { ReactNode } from "react";
import {
    ColumnView,
    GridView,
    type ItemFactoryRenderArgs,
    ItemObject,
    type ListItem,
    ListView,
    useFlattenListModel,
    useItemFactory,
    useListModel,
    useTreeListModel,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListView, GtkNoSelection, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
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

const getText = (value: unknown): unknown =>
    typeof value === "object" && value !== null && "value" in value ? value.value : value;

const getId = ({ id }: { id: string }): string => id;
const getData = ({ data }: Group): Row[] => data;
const getChildren = ({ children }: Row): readonly Row[] | null => children ?? null;
const renderRow = ({ item }: ItemFactoryRenderArgs<Row>): ReactNode => <GtkLabel label={item.value} />;

const FlatList = ({ items, onView }: ViewProps): ReactNode => {
    const model = useListModel(items, { key: getId });
    const [factory, cells] = useItemFactory(renderRow);

    return (
        <>
            <GtkListView ref={onView} model={<GtkNoSelection model={model} />} factory={factory} />
            {cells}
        </>
    );
};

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
    ["GtkListView through useListModel", FlatList],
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

const findRow = (view: View, text: string): number => {
    const model = view.getModel();

    for (let position = 0; position < (model?.getNItems() ?? 0); position++) {
        const row = model?.getItem(position) ?? null;
        const item = row instanceof Gtk.TreeListRow ? row.getItem() : row;

        if (item instanceof ItemObject && getText(item.value) === text) {
            return position;
        }
    }

    throw new Error(`Expected the model to hold ${text}`);
};

const findList = (widget: Gtk.Widget): Gtk.Widget => {
    let list = widget;

    for (let parent = widget.getParent(); parent !== null && !(list instanceof Gtk.ListBase);) {
        list = parent;
        parent = parent.getParent();
    }

    return list;
};

const findOffset = (widget: Gtk.Widget, text: string): number | null => {
    if (widget instanceof Gtk.Label && widget.getLabel() === text && widget.getMapped()) {
        return widget.computeBounds(findList(widget))[1].getY();
    }

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const offset = findOffset(child, text);

        if (offset !== null) {
            return offset;
        }
    }

    return null;
};

const renderAt = async (View: (props: ViewProps) => ReactNode, text: string) => {
    const shown: { view: View | null } = { view: null };

    const page = (items: Row[]): ReactNode => (
        <GtkScrolledWindow minContentHeight={400} maxContentHeight={400}>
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

    scrollTo(view, COUNT - 1);
    await frames(view, 3);
    scrollTo(view, findRow(view, text));
    await frames(view, 3);

    return {
        view,
        show: async (items: Row[]): Promise<void> => {
            await rerender(page(items));
            await frames(view, 3);
        },
    };
};

describe.each(views)("a filtered %s", (_name, View) => {
    it("shows the next remaining row in the place of a top row that a filter removes with rows near it", async () => {
        const { view, show } = await renderAt(View, "Row 5000");
        const offset = findOffset(view, "Row 5000");
        await show(rows.filter((_, index) => index < 3000 || index > 5020 || (index < 5000 && index % 2 === 1)));
        expect(offset).not.toBeNull();
        expect(findOffset(view, "Row 5021")).toBe(offset);
    });

    it("joins the changes of a filter that keeps most rows, and keeps the top row in its place", async () => {
        const { view, show } = await renderAt(View, "Row 5002");
        const offset = findOffset(view, "Row 5002");
        let changes = 0;

        view.getModel()?.connect("items-changed", () => {
            changes += 1;
        });

        await show(rows.filter((_, index) => index % 5 > 1));
        expect(changes).toBeLessThan(1000);
        expect(offset).not.toBeNull();
        expect(findOffset(view, "Row 5002")).toBe(offset);
    });
});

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
