import type { ReactNode } from "react";
import { ColumnView, ComboRow, DropDown, GridView, type ListItem, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3ExactItemIds: true;
    }
}

type Scheme = "light" | "dark";
type Folder = "mail" | "inbox";

const schemes: ListItem<string, Scheme>[] = [
    { id: "light", value: "Light" },
    { id: "dark", value: "Dark" },
];

const groups = [{ id: "schemes", value: "Schemes", data: schemes }];

const folders: ListItem<string, Folder>[] = [
    { id: "mail", value: "Mail", children: [{ id: "inbox", value: "Inbox" }] },
];

const columns = [{ id: "name", title: "Name", renderCell: ({ item }: { item: string }) => <GtkLabel label={item} /> }];

const renderItem = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;

const SchemePicker = (): ReactNode => {
    const [scheme, setScheme] = useState<Scheme>("dark");

    return (
        <DropDown
            items={schemes}
            selectedId={scheme}
            onSelectionChanged={(id) => {
                expectTypeOf(id).toEqualTypeOf<Scheme | null>();

                if (id !== null) {
                    setScheme(id);
                }
            }}
        />
    );
};

describe("item ids under future.v3ExactItemIds", () => {
    it("reject a selected id that no item of a drop-down or combo row has", () => {
        const usage = () => [
            // @ts-expect-error no item has this id
            <DropDown key="items" items={schemes} selectedId="ligth" />,
            // @ts-expect-error no item has this id
            <DropDown key="sections" sections={groups} selectedId="ligth" />,
            // @ts-expect-error no item has this id
            <DropDown key="inline" items={[{ id: "light", value: "Light" }]} selectedId="ligth" />,
            // @ts-expect-error no item has this id
            <ComboRow key="row" items={schemes} selectedId="ligth" />,
        ];

        expectTypeOf(usage).toBeFunction();
    });

    it("reject selected and expanded ids that no item of a list has", () => {
        const usage = () => [
            // @ts-expect-error no item has this id
            <ListView key="list" items={folders} selectedIds={["mial"]} renderItem={renderItem} />,
            // @ts-expect-error no item has this id
            <ListView key="list-default" items={folders} defaultSelectedIds={["mial"]} renderItem={renderItem} />,
            // @ts-expect-error no item has this id
            <ListView key="tree" items={folders} expandedIds={["mial"]} renderItem={renderItem} />,
            // @ts-expect-error no item has this id
            <ListView key="tree-default" items={folders} defaultExpandedIds={["mial"]} renderItem={renderItem} />,
            // @ts-expect-error no item has this id
            <GridView key="grid" items={schemes} selectedIds={["ligth"]} renderItem={renderItem} />,
            // @ts-expect-error no item has this id
            <ColumnView key="columns" items={schemes} selectedIds={["ligth"]} columns={columns} />,
            // @ts-expect-error no item has this id
            <ColumnView key="column-tree" items={folders} expandedIds={["mial"]} columns={columns} />,
        ];

        expectTypeOf(usage).toBeFunction();
    });

    it("take any string where the ids of the items are strings", () => {
        const usage = (names: string[], name: string) => [
            <DropDown key="items" items={names.map((id) => ({ id, value: id }))} selectedId={name} />,
            <DropDown
                key="mixed"
                items={[{ id: "", value: "All" }, ...names.map((id) => ({ id, value: id }))]}
                selectedId={name}
            />,
            <DropDown key="empty" items={[]} selectedId={name} />,
            <DropDown<string> key="explicit" items={[{ id: "light", value: "Light" }]} selectedId={name} />,
            <ListView
                key="list"
                items={names.map((id) => ({ id, value: id }))}
                selectedIds={names}
                expandedIds={names}
                renderItem={renderItem}
            />,
        ];

        expectTypeOf(usage).toBeFunction();
    });

    it("follow state that has the type of the items' ids", async () => {
        await render(<SchemePicker />);
        const picker = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(picker).toHaveDisplayValue("Dark");
        await userEvent.selectOptions(picker, 0);
        expect(picker).toHaveDisplayValue("Light");
    });
});
