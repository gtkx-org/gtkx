import {
    ColumnView,
    type ColumnViewColumn,
    DropDown,
    type ListItem,
    ListView,
    type ListViewProps,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { type ReactNode, useEffect, useRef } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const items: ListItem<string>[] = [
    { id: "a", value: "alpha" },
    { id: "b", value: "beta" },
];

const tree: ListItem<string>[] = [{ id: "group", value: "group", children: [{ id: "child", value: "child" }] }];

const columns: ColumnViewColumn<string>[] = [
    { id: "name", title: "Name", renderCell: ({ item }) => <GtkLabel label={item} /> },
];

const isSelected = (row: Gtk.Widget): boolean => (row.getStateFlags() & Gtk.StateFlags.SELECTED) !== 0;
const selectedRows = (): boolean[] => screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM).map(isSelected);
const renderLabel = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;

const TreeTable = (props: { defaultExpandedIds?: string[]; onExpandedChange?: (ids: string[]) => void }) => (
    <GtkScrolledWindow vexpand>
        <ColumnView<string> columns={columns} items={tree} {...props} />
    </GtkScrolledWindow>
);

const ScrollingList = (props: Pick<ListViewProps, "selectedIds" | "defaultSelectedIds" | "onSelectionChanged">) => {
    const ref = useRef<Gtk.ListView>(null);

    useEffect(() => {
        ref.current?.scrollTo(1, Gtk.ListScrollFlags.SELECT, null);
    }, []);

    return <ListView<string> ref={ref} items={items} renderItem={renderLabel} {...props} />;
};

const observeStderr = () => {
    const stderr = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        stderr.mockRestore();
    });

    return stderr;
};

describe.skipIf(future.v3ControlledRestore)("selection and expansion without future.v3ControlledRestore", () => {
    it("keeps an omitted selectedIds empty and warns once in development that a change handler comes without it", async () => {
        const stderr = observeStderr();
        const onSelectionChanged = vi.fn();
        const { rerender } = await render(<ListView<string> items={items} renderItem={renderLabel} />);
        expect(stderr).not.toHaveBeenCalled();

        await rerender(
            <ListView<string> items={items} renderItem={renderLabel} onSelectionChanged={onSelectionChanged} />,
        );

        await userEvent.click(screen.getByText("beta"));
        expect(onSelectionChanged).toHaveBeenCalledWith(["b"]);
        expect(selectedRows()).toEqual([false, false]);
        expect(stderr).toHaveBeenCalledOnce();

        await rerender(
            <GtkBox>
                <ListView<string> items={items} renderItem={renderLabel} onSelectionChanged={onSelectionChanged} />
                <TreeTable onExpandedChange={vi.fn()} />
            </GtkBox>,
        );

        expect(stderr).toHaveBeenCalledTimes(2);
    });
});

describe.runIf(future.v3ControlledRestore)("selection and expansion with future.v3ControlledRestore", () => {
    it("ListView: lets the user select a row when selectedIds is left out", async () => {
        await render(<ListView<string> items={items} renderItem={renderLabel} />);
        await userEvent.click(screen.getByText("beta"));
        expect(selectedRows()).toEqual([false, true]);
    });

    it("ListView: keeps the row an effect selects at mount when selectedIds is left out", async () => {
        const onSelectionChanged = vi.fn();
        await render(<ScrollingList onSelectionChanged={onSelectionChanged} />);
        expect(selectedRows()).toEqual([false, true]);
        expect(onSelectionChanged).toHaveBeenCalledExactlyOnceWith(["b"]);
    });

    it("ColumnView: lets the user expand a row when expandedIds is left out", async () => {
        await render(<TreeTable />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "group" }));
        expect(screen.queryByText("child")).not.toBeNull();
    });

    it("keeps the selection and expansion the view holds once selectedIds and expandedIds are removed", async () => {
        const view = (selectedIds?: string[], expandedIds?: string[]) => (
            <GtkBox>
                <ListView<string> items={items} renderItem={renderLabel} selectedIds={selectedIds} />
                <GtkScrolledWindow vexpand>
                    <ColumnView<string> columns={columns} items={tree} expandedIds={expandedIds} />
                </GtkScrolledWindow>
            </GtkBox>
        );

        const { rerender } = await render(view(["a"], ["group"]));
        await rerender(view());
        expect(selectedRows()).toEqual([true, false]);
        expect(screen.queryByText("child")).not.toBeNull();
        await rerender(view(["b"], []));
        await rerender(view());
        expect(selectedRows()).toEqual([false, true]);
        expect(screen.queryByText("child")).toBeNull();
    });

    it("DropDown: keeps the user's choice when selectedId is left out", async () => {
        await render(<DropDown<string> items={items} />);
        const dropDown = screen.getByRole<Gtk.DropDown>(Gtk.AccessibleRole.COMBO_BOX);
        await userEvent.selectOptions(dropDown, 1);
        expect(dropDown.getSelected()).toBe(1);
    });
});

describe("defaultSelectedIds and defaultExpandedIds", () => {
    it("selects the rows defaultSelectedIds names on mount, then leaves the selection to the user", async () => {
        const onSelectionChanged = vi.fn();

        const list = (defaultSelectedIds: string[]) => (
            <ListView<string>
                items={items}
                renderItem={renderLabel}
                defaultSelectedIds={defaultSelectedIds}
                onSelectionChanged={onSelectionChanged}
            />
        );

        const { rerender } = await render(list(["a"]));
        expect(selectedRows()).toEqual([true, false]);
        await userEvent.click(screen.getByText("beta"));
        expect(onSelectionChanged).toHaveBeenCalledWith(["b"]);
        expect(selectedRows()).toEqual([false, true]);
        await rerender(list(["a"]));
        expect(selectedRows()).toEqual([false, true]);
    });

    it.each([
        [
            "selects the row an effect selects at mount instead of defaultSelectedIds",
            "defaultSelectedIds",
            [false, true],
        ],
        ["keeps selectedIds when an effect selects another row at mount", "selectedIds", [true, false]],
    ])("%s, and reports that row", async (_name, prop, selected) => {
        const onSelectionChanged = vi.fn();
        await render(<ScrollingList {...{ [prop]: ["a"] }} onSelectionChanged={onSelectionChanged} />);
        expect(selectedRows()).toEqual(selected);
        expect(onSelectionChanged).toHaveBeenCalledExactlyOnceWith(["b"]);
    });

    it("selects the row an effect selects at mount when defaultSelectedIds names no row", async () => {
        const onSelectionChanged = vi.fn();
        await render(<ScrollingList defaultSelectedIds={["gone"]} onSelectionChanged={onSelectionChanged} />);
        expect(selectedRows()).toEqual([false, true]);
        expect(onSelectionChanged).toHaveBeenLastCalledWith(["b"]);
    });

    it("expands the rows defaultExpandedIds names on mount, then leaves the expansion to the user", async () => {
        const onExpandedChange = vi.fn();

        const { rerender } = await render(
            <TreeTable defaultExpandedIds={["group"]} onExpandedChange={onExpandedChange} />,
        );

        expect(screen.queryByText("child")).not.toBeNull();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "group" }));
        expect(onExpandedChange).toHaveBeenCalledWith([]);
        expect(screen.queryByText("child")).toBeNull();
        await rerender(<TreeTable defaultExpandedIds={["group"]} onExpandedChange={onExpandedChange} />);
        expect(screen.queryByText("child")).toBeNull();
    });
});
