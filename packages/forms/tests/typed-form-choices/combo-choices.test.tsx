import type { ListItem } from "@gtkx/components";
import type { ReactNode } from "react";
import { ComboRow, type ComboRowProps, useForm } from "@gtkx/forms";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3TypedFormChoices: true;
    }
}

type Sort = "newest" | "oldest";
type Values = { sort: Sort; folder: string };

const SORTS = [
    { id: "newest", value: "Newest first" },
    { id: "oldest", value: "Oldest first" },
] as const;

const FOLDERS = [{ id: "inbox", value: "Inbox" }];

const SortForm = ({ onSort }: { onSort: (sort: Sort | null) => void }): ReactNode => {
    const form = useForm<Values>({ defaultValues: { sort: "newest", folder: "inbox" } });

    return (
        <AdwPreferencesGroup>
            <ComboRow control={form.control} name="sort" title="Sort" items={SORTS} onSelectionChanged={onSort} />
            <ComboRow control={form.control} name="folder" title="Folder" items={FOLDERS} />
        </AdwPreferencesGroup>
    );
};

describe("ComboRow choices under future.v3TypedFormChoices", () => {
    it("have ids of the field's type", () => {
        type SortRowProps = ComboRowProps<Values, "sort", Values, string>;
        type Items = NonNullable<SortRowProps["items"]>;
        expectTypeOf<Items[number]["id"]>().toEqualTypeOf<Sort>();
        expectTypeOf<ListItem<string, Sort>[]>().toExtend<Items>();
        expectTypeOf<ListItem<string, "oldset">[]>().not.toExtend<Items>();
        expectTypeOf<ListItem<string>[]>().not.toExtend<Items>();
        expectTypeOf<Parameters<NonNullable<SortRowProps["onSelectionChanged"]>>>().toEqualTypeOf<[Sort | null]>();
    });

    it("keep any string for a form without a type", () => {
        expectTypeOf<Parameters<NonNullable<ComboRowProps["onSelectionChanged"]>>>().toEqualTypeOf<[string | null]>();
    });

    it("report the id of the choice the user selects", async () => {
        const onSort = vi.fn<(sort: Sort | null) => void>();
        await render(<SortForm onSort={onSort} />);
        await userEvent.selectOptions(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX, { name: "Sort" }), 1);
        expect(onSort).toHaveBeenLastCalledWith("oldest");
    });
});
