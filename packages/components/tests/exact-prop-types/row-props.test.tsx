import type { ReactNode } from "react";
import { ColumnView, GridView, ListItemFactory, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { describe, expect, expectTypeOf, it } from "vitest";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3ExactPropTypes: true;
    }
}

const items = [{ id: "ada", value: "Ada" }];
const columns = [{ id: "name", title: "Name", renderCell: ({ item }: { item: string }) => <GtkLabel label={item} /> }];

const renderItem = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;

describe("rowProps under future.v3ExactPropTypes", () => {
    it("refuse GTK's names beside a valid one", () => {
        const usage = () => [
            <ListView
                key="list"
                items={items}
                // @ts-expect-error the name is isFocusable
                rowProps={({ item }) => ({ accessibleLabel: item, focusable: false })}
                renderItem={renderItem}
            />,
            <GridView
                key="grid"
                items={items}
                // @ts-expect-error the name is isActivatable
                rowProps={({ item }) => ({ accessibleLabel: item, activatable: false })}
                renderItem={renderItem}
            />,
            <ColumnView
                key="columns"
                items={items}
                // @ts-expect-error the name is isSelectable
                rowProps={({ item }) => ({ accessibleLabel: item, selectable: false })}
                columns={columns}
            />,
            <ListItemFactory
                key="factory"
                itemClass={Gtk.StringObject}
                // @ts-expect-error the name is isFocusable
                rowProps={({ item }) => ({ accessibleLabel: item.getString(), focusable: false })}
                renderItem={({ item }) => <GtkLabel label={item.getString()} />}
            />,
        ];

        expectTypeOf(usage).toBeFunction();
    });

    it("take the names that the rows read", async () => {
        await render(
            <ListView
                items={items}
                rowProps={({ item }) => ({ accessibleLabel: item, isFocusable: false, cssClasses: ["card"] })}
                renderItem={renderItem}
            />,
        );

        const row = screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Ada" });
        expect(row).toHaveObjectProperty("focusable", false);
        expect(row).toHaveClass("card");
    });
});
