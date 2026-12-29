import type { ReactNode } from "react";
import { type ListItem, type ListSection, ListView } from "@gtkx/components";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { describe, expect, expectTypeOf, it } from "vitest";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3WiderPropTypes: true;
    }
}

const folders = [
    { id: "mail", value: "Mail", children: [{ id: "inbox", value: "Inbox" }] },
    { id: "trash", value: "Trash" },
] as const;

const groups = [{ id: "all", value: "All", data: folders }] as const;

const renderItem = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;

describe("nested arrays under future.v3WiderPropTypes", () => {
    it("are readonly", () => {
        expectTypeOf<ListItem<string>["children"]>().toEqualTypeOf<readonly ListItem<string>[] | undefined>();
        expectTypeOf<ListSection<string, string>["data"]>().toEqualTypeOf<readonly ListItem<string>[]>();
    });

    it("render as a tree and as sections from `as const` data", async () => {
        const { rerender } = await render(<ListView items={folders} expandedIds={["mail"]} renderItem={renderItem} />);
        expect(await screen.findByText("Inbox")).toBeVisible();
        await rerender(<ListView sections={groups} expandedIds={["mail"]} renderItem={renderItem} />);
        expect(await screen.findByText("Inbox")).toBeVisible();
    });
});
