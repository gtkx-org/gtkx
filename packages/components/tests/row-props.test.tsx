import type {
    ExpanderDescriptions,
    ListItem,
    ListItemRenderArgs,
    ListItemRenderer,
    ListRowProps,
    ListRowPropsResolver,
} from "@gtkx/components";
import type { ReactElement, ReactNode } from "react";
import { ColumnView, GridView, ListItemFactory, ListView } from "@gtkx/components";
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkDropTarget,
    GtkEventControllerMotion,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { act, getWidgetText, render, screen, userEvent } from "@gtkx/testing";
import { useEffect } from "react";
import { describe, expect, it } from "vitest";
import { expanderNamed, listRowByName } from "./helpers/expanders.js";
import { unfinalized, watch } from "./helpers/model-release.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type ViewKind = "ListView" | "GridView" | "ColumnView";

type ViewProps = {
    kind: ViewKind;
    items: ListItem<string>[];
    rowProps?: ListRowPropsResolver<string>;
    renderItem?: ListItemRenderer<string>;
    expanderDescriptions?: ExpanderDescriptions;
    defaultExpandedIds?: string[];
};

type LifetimeProps = { name: string; log: string[] };

const VIEWS: ViewKind[] = ["ListView", "GridView", "ColumnView"];
const TREES: ViewKind[] = ["ListView", "ColumnView"];

const ROW_ROLES = {
    ListView: Gtk.AccessibleRole.LIST_ITEM,
    GridView: Gtk.AccessibleRole.GRID_CELL,
    ColumnView: Gtk.AccessibleRole.ROW,
};

const letters = toItems(["Alpha", "Beta", "Gamma"]);
const many = toItems(Array.from({ length: 2000 }, (_, index) => `Item ${String(index)}`));
const office: ListItem<string>[] = [{ id: "office", value: "Office", children: [{ id: "writer", value: "Writer" }] }];

const renderText = ({ item }: ListItemRenderArgs<string>): ReactNode => <GtkLabel label={item} />;
const renderButton = ({ item }: ListItemRenderArgs<string>): ReactNode => <GtkButton label={item} />;
const renderCopy = ({ item }: ListItemRenderArgs<string>): ReactNode => <GtkLabel label={`${item} copy`} />;

const nameRow = ({ item }: ListItemRenderArgs<string>): ListRowProps => ({
    accessibleLabel: `${item}, partly checked`,
    accessibleDescription: "614 megabytes",
});

function toItems(values: string[]): ListItem<string>[] {
    return values.map((value) => ({ id: value, value }));
}

const View = ({
    kind,
    renderItem = renderText,
    expanderDescriptions,
    defaultExpandedIds,
    ...view
}: ViewProps): ReactNode => (
    <ScrollWrapper minContentHeight={300} maxContentHeight={300}>
        {kind === "GridView" && <GridView {...view} maxColumns={1} renderItem={renderItem} />}
        {kind === "ListView" && (
            <ListView
                {...view}
                expanderDescriptions={expanderDescriptions}
                defaultExpandedIds={defaultExpandedIds}
                renderItem={renderItem}
            />
        )}
        {kind === "ColumnView" && (
            <ColumnView
                {...view}
                expanderDescriptions={expanderDescriptions}
                defaultExpandedIds={defaultExpandedIds}
                columns={[
                    { id: "name", title: "Name", renderCell: renderItem },
                    { id: "copy", title: "Copy", renderCell: renderCopy },
                ]}
            />
        )}
    </ScrollWrapper>
);

const getRow = (text: string): Gtk.Widget => {
    let row: Gtk.Widget = screen.getByText(text);

    for (let parent = row.getParent(); !(parent instanceof Gtk.ListBase); parent = row.getParent()) {
        if (parent === null) {
            throw new TypeError(`Expected ${text} to be in a row`);
        }

        row = parent;
    }

    return row;
};

const getRowsWithClass = (name: string): string[] =>
    screen
        .getAllByText(/^(?:Alpha|Beta|Gamma|Item \d+)$/)
        .map((label) => getWidgetText(label) ?? "")
        .filter((text) => getRow(text).hasCssClass(name));

const markOnly =
    (marked: string, name = "added"): ListRowPropsResolver<string> =>
    ({ item }) => ({ cssClasses: item === marked ? [name] : [] });

const logDrops =
    (drops: string[]): ListRowPropsResolver<string> =>
    ({ item }) => ({
        controllers: (
            <GtkDropTarget
                types={[GObject.TYPE_STRING]}
                actions={Gdk.DragAction.COPY}
                onDrop={(value) => {
                    drops.push(`${value.getString() ?? ""} on ${item}`);

                    return true;
                }}
            />
        ),
    });

const Lifetime = ({ name, log }: LifetimeProps): ReactNode => {
    useEffect(() => {
        log.push(`mount ${name}`);

        return () => {
            log.push(`unmount ${name}`);
        };
    }, [name, log]);

    return <GtkEventControllerMotion />;
};

const scrollToEnd = async (): Promise<void> => {
    await act(() => {
        const adjustment = getRow("Item 0").getAncestor(Gtk.ScrolledWindow)?.getVadjustment();
        adjustment?.setValue(adjustment.getUpper());
    });

    await screen.findByText("Item 1999");
};

describe.each(VIEWS)("cssClasses of the rowProps of a %s", (kind) => {
    it("follow the items that ask for them", async () => {
        const { rerender } = await render(<View kind={kind} items={letters} rowProps={markOnly("Beta")} />);
        expect(getRowsWithClass("added")).toEqual(["Beta"]);
        await rerender(<View kind={kind} items={letters.toReversed()} rowProps={markOnly("Beta")} />);
        expect(getRowsWithClass("added")).toEqual(["Beta"]);
        await rerender(<View kind={kind} items={letters} rowProps={markOnly("Gamma")} />);
        expect(getRowsWithClass("added")).toEqual(["Gamma"]);
        await rerender(<View kind={kind} items={letters} />);
        expect(getRowsWithClass("added")).toEqual([]);
    });

    it("stay with their item while the view scrolls", async () => {
        await render(<View kind={kind} items={many} rowProps={markOnly("Item 1999")} />);
        expect(getRowsWithClass("added")).toEqual([]);
        await scrollToEnd();
        expect(getRowsWithClass("added")).toEqual(["Item 1999"]);
    });

    it("leave the classes that GTK gives a row", async () => {
        const { rerender } = await render(
            <View kind={kind} items={letters} rowProps={markOnly("Beta", "activatable")} />,
        );

        await rerender(<View kind={kind} items={letters} rowProps={markOnly("Beta", "")} />);
        expect(getRowsWithClass("activatable")).toEqual(["Alpha", "Beta", "Gamma"]);
    });
});

describe.each(VIEWS)("controllers of the rowProps of a %s", (kind) => {
    it("handle events of the row that shows their item", async () => {
        const drops: string[] = [];
        const { rerender } = await render(<View kind={kind} items={letters} rowProps={logDrops(drops)} />);
        await userEvent.drop(getRow("Beta"), "note");
        await rerender(<View kind={kind} items={letters.toReversed()} rowProps={logDrops(drops)} />);
        await userEvent.drop(getRow("Alpha"), "photo");
        expect(drops).toEqual(["note on Beta", "photo on Alpha"]);
    });

    it("handle events of a row that scrolling binds to another item", async () => {
        const drops: string[] = [];
        await render(<View kind={kind} items={many} rowProps={logDrops(drops)} />);
        await scrollToEnd();
        await userEvent.drop(getRow("Item 1999"), "note");
        expect(drops).toEqual(["note on Item 1999"]);
    });

    it("unmount with their item", async () => {
        const log: string[] = [];

        const rowProps = ({ item }: ListItemRenderArgs<string>) => ({
            controllers: <Lifetime name={item} log={log} />,
        });

        const { rerender } = await render(<View kind={kind} items={letters} rowProps={rowProps} />);
        expect(log.toSorted()).toEqual(["mount Alpha", "mount Beta", "mount Gamma"]);
        log.length = 0;
        await rerender(<View kind={kind} items={letters.slice(1)} rowProps={rowProps} />);
        expect(log).toContain("unmount Alpha");
        await rerender(<View kind={kind} items={letters.slice(1)} />);
        expect(log).toEqual(expect.arrayContaining(["unmount Beta", "unmount Gamma"]));
    });

    it("let go of the row of a removed item", async () => {
        const { rerender } = await render(<View kind={kind} items={letters} rowProps={logDrops([])} />);
        const names = [watch("row", getRow("Alpha"))];
        await rerender(<View kind={kind} items={letters.slice(1)} rowProps={logDrops([])} />);
        expect(await unfinalized(names)).toEqual([]);
    });
});

describe.each(VIEWS)("rowProps of the rows of a %s without content", (kind) => {
    it("reach the row and let go of it when its item leaves", async () => {
        const log: string[] = [];

        const getRows = (): Gtk.Accessible[] =>
            screen.getAllByRole(ROW_ROLES[kind]).slice(kind === "ColumnView" ? 1 : 0);

        const rowProps = ({ item }: ListItemRenderArgs<string>): ListRowProps => ({
            cssClasses: ["added"],
            controllers: <Lifetime name={item} log={log} />,
        });

        const draw = (items: ListItem<string>[]): ReactNode => (
            <View kind={kind} items={items} rowProps={rowProps} renderItem={() => null} />
        );

        const { rerender } = await render(draw(letters));
        expect(log.toSorted()).toEqual(["mount Alpha", "mount Beta", "mount Gamma"]);
        expect(getRows()).toHaveLength(3);

        for (const row of getRows()) {
            expect(row).toHaveClass("added");
        }

        await rerender(draw(letters.slice(1)));
        expect(log).toContain("unmount Alpha");
    });
});

describe("rowProps of a ColumnView whose first column hides", () => {
    it("stay on the rows", async () => {
        const drops: string[] = [];

        const draw = (isFirstVisible: boolean): ReactNode => (
            <ColumnView
                items={letters}
                rowProps={(args) => ({ ...markOnly("Beta")(args), ...logDrops(drops)(args) })}
                columns={[
                    { id: "copy", title: "Copy", visible: isFirstVisible, renderCell: renderCopy },
                    { id: "name", title: "Name", renderCell: renderText },
                ]}
            />
        );

        const { rerender } = await render(draw(true));
        await rerender(draw(false));
        expect(getRowsWithClass("added")).toEqual(["Beta"]);
        await userEvent.drop(getRow("Gamma"), "note");
        expect(drops).toEqual(["note on Gamma"]);
    });
});

describe("cssClasses and controllers of a ListItemFactory", () => {
    const drawFactory = (drops: string[]): ReactElement => (
        <ListItemFactory
            itemClass={Gtk.StringObject}
            rowProps={({ item, index }): ListRowProps => ({
                ...logDrops(drops)({ item: item.getString(), index }),
                cssClasses: ["added"],
            })}
            renderItem={({ item }) => <GtkLabel label={item.getString()} />}
        />
    );

    const model = <GtkNoSelection model={<GtkStringList strings={["one"]} />} />;

    it("go to the row of a list view", async () => {
        const drops: string[] = [];
        await render(<GtkListView model={model} factory={drawFactory(drops)} />);
        expect(getRow("one")).toHaveClass("added");
        await userEvent.drop(getRow("one"), "note");
        expect(drops).toEqual(["note on one"]);
    });

    it("go to the cell of a column", async () => {
        const drops: string[] = [];

        await render(
            <GtkColumnView model={model}>
                <GtkColumnViewColumn title="Name" factory={drawFactory(drops)} />
            </GtkColumnView>,
        );

        expect(screen.getByRole(Gtk.AccessibleRole.GRID_CELL)).toHaveClass("added");
        expect(getRow("one")).not.toHaveClass("added");
        await userEvent.drop(screen.getByRole(Gtk.AccessibleRole.GRID_CELL), "note");
        expect(drops).toEqual(["note on one"]);
    });
});

describe.each(TREES)("accessible texts of the rowProps of a tree in a %s", (kind) => {
    it("name and describe the widget that takes the focus", async () => {
        await render(<View kind={kind} items={office} rowProps={nameRow} />);
        const window = screen.getByText("Office").getRoot() as Gtk.Window;
        await userEvent.tab(window);
        expect(window.getFocus()).toHaveAccessibleName("Office, partly checked");
        expect(window.getFocus()).toHaveAccessibleDescription("614 megabytes");
    });

    it("come before the wording of the expander", async () => {
        const descriptions = { expand: "Expand", collapse: "Collapse" };
        await render(<View kind={kind} items={office} rowProps={nameRow} expanderDescriptions={descriptions} />);
        expect(expanderNamed("Office, partly checked")).toHaveAccessibleDescription("614 megabytes, Expand");
    });

    it("follow the expansion of the row", async () => {
        const rowProps = ({ item, isExpanded }: ListItemRenderArgs<string>): ListRowProps => ({
            accessibleLabel: isExpanded === true ? `${item}, open` : `${item}, closed`,
        });

        await render(<View kind={kind} items={office} defaultExpandedIds={[]} rowProps={rowProps} />);

        await act(() => {
            listRowByName("Office, closed").setExpanded(true);
        });

        expect(expanderNamed("Office, open")).toBeVisible();
        expect(expanderNamed("Writer, closed")).toBeVisible();
    });

    it("stay when the content of the row is replaced and go with the props", async () => {
        const { rerender } = await render(
            <View kind={kind} items={office} rowProps={nameRow} renderItem={renderText} />,
        );

        await rerender(<View kind={kind} items={office} rowProps={nameRow} renderItem={renderButton} />);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Office" })).toBeVisible();
        expect(expanderNamed("Office, partly checked")).toBeVisible();
        await rerender(<View kind={kind} items={office} renderItem={renderText} />);
        expect(expanderNamed("Office")).not.toHaveAccessibleDescription();
    });
});
