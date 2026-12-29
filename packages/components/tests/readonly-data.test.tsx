import {
    ColumnView,
    type ColumnViewColumn,
    ComboRow,
    DropDown,
    GridView,
    type ListItem,
    type ListSection,
    ListView,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListBox } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";
import { getSelectionModel } from "./helpers/selection-model.js";

type CollectionWidget = Pick<Gtk.ListView, "getModel">;

type ViewProps = {
    ref: (view: CollectionWidget | null) => void;
    items: readonly ListItem<string>[];
    selectedIds: readonly string[];
};

const exitActions = [
    { id: "close", value: "Close the window" },
    { id: "restart", value: "Run the command again" },
] as const;

const items: readonly ListItem<string>[] = Object.freeze([
    { id: "a", value: "alpha" },
    { id: "b", value: "beta" },
]);

const tree: readonly ListItem<string>[] = [
    { id: "group", value: "group", children: [{ id: "child", value: "child" }] },
];

const sections: readonly ListSection<string, string>[] = [{ id: "all", value: "All", data: [...items] }];

const columns: readonly ColumnViewColumn<string>[] = [
    { id: "name", title: "Name", renderCell: ({ item }) => <GtkLabel label={item} /> },
];

const selectedIds: readonly string[] = Object.freeze(["b"]);
const expandedIds = ["group"] as const;

const views: [string, (props: ViewProps) => ReactNode][] = [
    ["ListView", (props) => <ListView {...props} renderItem={renderItem} />],
    ["GridView", (props) => <GridView {...props} renderItem={renderItem} />],
    ["ColumnView", (props) => <ColumnView {...props} columns={columns} />],
];

const renderItem = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;

describe("readonly arrays", () => {
    it.each(views)("are taken as the items and the selection of a %s", async (_name, View) => {
        const ref = createRef<CollectionWidget>();

        await render(
            <ScrollWrapper>
                <View
                    ref={(view) => {
                        ref.current = view;
                    }}
                    items={items}
                    selectedIds={selectedIds}
                />
            </ScrollWrapper>,
        );

        await screen.findByText("alpha");
        expect(getSelectionModel(ref).isSelected(1)).toBe(true);
    });

    it("are taken as sections and default selection", async () => {
        const ref = createRef<Gtk.ListView>();

        await render(
            <ListView ref={ref} sections={sections} defaultSelectedIds={selectedIds} renderItem={renderItem} />,
        );

        await screen.findByText("alpha");
        expect(getSelectionModel(ref).isSelected(1)).toBe(true);
    });

    it("are taken as the expansion and default expansion of a tree", async () => {
        const { rerender } = await render(<ListView items={tree} expandedIds={expandedIds} renderItem={renderItem} />);
        expect(await screen.findByText("child")).toBeVisible();
        await rerender(<ListView key="own" items={tree} defaultExpandedIds={expandedIds} renderItem={renderItem} />);
        expect(await screen.findByText("child")).toBeVisible();
    });

    it("are taken as the choices of a DropDown and a ComboRow", async () => {
        await render(
            <>
                <DropDown items={exitActions} selectedId="restart" />
                <GtkListBox>
                    <ComboRow
                        title="On exit"
                        items={exitActions}
                        selectedId="close"
                        onSelectionChanged={(id) => expectTypeOf(id).toEqualTypeOf<"close" | "restart" | null>()}
                    />
                </GtkListBox>
            </>,
        );

        const [dropDown, comboRow] = screen.getAllByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(dropDown).toHaveDisplayValue("Run the command again");
        expect(comboRow).toHaveDisplayValue("Close the window");
    });

    it("leave the children of an item and the data of a section mutable by default", () => {
        expectTypeOf<ListItem<string>["children"]>().toEqualTypeOf<ListItem<string>[] | undefined>();
        expectTypeOf<ListSection<string, string>["data"]>().toEqualTypeOf<ListItem<string>[]>();
    });
});
