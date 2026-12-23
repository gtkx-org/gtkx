import type { ReactNode } from "react";
import { ColumnView, GridView, type ListItem, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type ViewProps = {
    items: ListItem<string>[];
    selectedIds: string[];
    onSelectionChanged: (ids: string[]) => void;
    selectionMode?: Gtk.SelectionMode;
};

const renderLabel = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;
const items: ListItem<string>[] = ["mail", "notes"].map((id) => ({ id, value: id }));

describe.each<[string, (props: ViewProps) => ReactNode]>([
    ["ListView", (props) => <ListView<string> renderItem={renderLabel} {...props} />],
    ["GridView", (props) => <GridView<string> renderItem={renderLabel} {...props} />],
    [
        "ColumnView",
        (props) => <ColumnView<string> columns={[{ id: "name", title: "Name", renderCell: renderLabel }]} {...props} />,
    ],
])("%s given selectedIds that name a missing item", (_name, View) => {
    const draw = (props: ViewProps): ReactNode => (
        <ScrollWrapper>
            <View {...props} />
        </ScrollWrapper>
    );

    it.each([
        ["no row", []],
        ["a row", ["mail"]],
    ])("reports an empty selection once after %s was selected", async (_case, selectedIds) => {
        const onSelectionChanged = vi.fn();
        const { rerender } = await render(draw({ items, selectedIds, onSelectionChanged }));
        expect(onSelectionChanged).not.toHaveBeenCalled();
        await rerender(draw({ items, selectedIds: ["gone"], onSelectionChanged }));
        await rerender(draw({ items, selectedIds: ["gone"], onSelectionChanged }));
        expect(onSelectionChanged.mock.calls).toEqual([[[]]]);
    });

    it("reports the rows that stay selected, also when they were selected before", async () => {
        const onSelectionChanged = vi.fn();
        const props = { items, onSelectionChanged, selectionMode: Gtk.SelectionMode.MULTIPLE };
        const { rerender } = await render(draw({ ...props, selectedIds: ["mail"] }));
        await rerender(draw({ ...props, selectedIds: ["mail", "gone"] }));
        expect(onSelectionChanged.mock.calls).toEqual([[["mail"]]]);
    });
});
