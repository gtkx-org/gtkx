import type { ReactNode, Ref } from "react";
import { ListItemFactory, type ListItemRenderer, type ListRowProps, type ListRowPropsResolver } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkColumnView, GtkColumnViewColumn, GtkLabel, GtkNoSelection, GtkStringList } from "@gtkx/jsx/gtk";
import { act, render, screen } from "@gtkx/testing";
import { createRef, use } from "react";
import { describe, expect, it } from "vitest";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type TableProps = {
    strings?: string[];
    rowProps?: ListRowPropsResolver<Gtk.StringObject>;
    renderItem?: ListItemRenderer<Gtk.StringObject>;
    isVisible?: boolean;
    viewRef?: Ref<Gtk.ColumnView>;
};

const ONE_STRING = ["one"];
const MANY_STRINGS = Array.from({ length: 2000 }, (_, index) => `Item ${String(index)}`);
const { promise: unresolved } = Promise.withResolvers<string>();

const renderString: ListItemRenderer<Gtk.StringObject> = ({ item }) => <GtkLabel label={item.getString()} />;
const nameCell: ListRowPropsResolver<Gtk.StringObject> = ({ item }) => ({
    accessibleLabel: `Cell ${item.getString()}`,
    accessibleDescription: `About ${item.getString()}`,
});

const Unresolved = (): ReactNode => use(unresolved);

const Table = ({
    strings = ONE_STRING,
    rowProps,
    renderItem = renderString,
    isVisible = true,
    viewRef,
}: TableProps): ReactNode => (
    <ScrollWrapper minContentHeight={300}>
        <GtkColumnView
            ref={viewRef}
            visible={isVisible}
            model={<GtkNoSelection model={<GtkStringList strings={strings} />} />}
        >
            <GtkColumnViewColumn
                title="Name"
                factory={<ListItemFactory rowProps={rowProps} renderItem={renderItem} />}
            />
        </GtkColumnView>
    </ScrollWrapper>
);

const queryCell = (name: string): Gtk.Accessible | null => screen.queryByRole(Gtk.AccessibleRole.GRID_CELL, { name });

const expectUnnamed = (text: string): void => {
    const cell = queryCell(text);
    expect(cell).not.toBeNull();
    expect(cell).not.toHaveAccessibleDescription();
};

describe("rowProps of a ListItemFactory in a column", () => {
    it("names and describes the cell of each item", async () => {
        const { rerender } = await render(<Table strings={["one", "two"]} rowProps={nameCell} />);
        expect(queryCell("Cell one")).toHaveAccessibleDescription("About one");
        expect(queryCell("Cell two")).toHaveAccessibleDescription("About two");

        await rerender(<Table strings={["three", "two"]} rowProps={nameCell} />);
        expect(queryCell("Cell three")).toHaveAccessibleDescription("About three");
        expect(queryCell("Cell two")).toHaveAccessibleDescription("About two");
        expect(queryCell("Cell one")).toBeNull();
    });

    it("keeps the name of a cell that scrolling binds to an item of the same name", async () => {
        const viewRef = createRef<Gtk.ColumnView>();
        const rowProps = (): ListRowProps => ({ accessibleLabel: "Shared" });
        await render(<Table viewRef={viewRef} strings={MANY_STRINGS} rowProps={rowProps} />);
        await act(() => {
            viewRef.current?.scrollTo(MANY_STRINGS.length - 1, null, Gtk.ListScrollFlags.NONE, null);
        });
        expect(await screen.findByText("Item 1999")).toBeVisible();

        for (const cell of screen.getAllByRole(Gtk.AccessibleRole.GRID_CELL)) {
            expect(cell).toHaveAccessibleName("Shared");
        }
    });

    it("names a cell whose content is still loading", async () => {
        await render(<Table rowProps={nameCell} renderItem={() => <Unresolved />} />);
        expect(queryCell("Cell one")).toHaveAccessibleDescription("About one");
    });

    it("leaves the cell to its content once the props are gone", async () => {
        const { rerender } = await render(<Table rowProps={nameCell} />);
        expect(queryCell("Cell one")).not.toBeNull();

        await rerender(<Table rowProps={() => ({})} />);
        expectUnnamed("one");

        await rerender(<Table rowProps={nameCell} />);
        expect(queryCell("Cell one")).not.toBeNull();

        await rerender(<Table />);
        expectUnnamed("one");
    });

    it("names the cells of a view that was hidden from the latest props", async () => {
        const { rerender } = await render(<Table rowProps={nameCell} />);
        await rerender(<Table isVisible={false} rowProps={nameCell} />);
        await rerender(<Table rowProps={nameCell} />);
        expect(queryCell("Cell one")).toHaveAccessibleDescription("About one");

        await rerender(<Table isVisible={false} rowProps={nameCell} />);
        await rerender(<Table isVisible={false} />);
        await rerender(<Table />);
        expectUnnamed("one");
    });
});
