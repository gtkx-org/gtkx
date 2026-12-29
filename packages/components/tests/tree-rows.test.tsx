import type { ReactNode } from "react";
import { ColumnView, type ListItem, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { expanderNamed, listRowByName } from "./helpers/expanders.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type TreeProps = {
    items: ListItem<string>[];
    selectedIds?: string[];
    defaultSelectedIds?: string[];
    onSelectionChanged?: (ids: string[]) => void;
    selectionMode?: Gtk.SelectionMode;
    expandedIds?: string[];
    defaultExpandedIds?: string[];
    onExpandedChange?: (ids: string[]) => void;
    renderCell?: (args: { item: string }) => ReactNode;
};

type HeldTreeProps = Omit<TreeProps, "expandedIds"> & { initialIds: string[] };

const renderLabel = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;
const renderEntry = ({ item }: { item: string }): ReactNode => <GtkEntry accessibleLabel={item} />;
const leaf = (id: string): ListItem<string> => ({ id, value: id });
const branch = (id: string, children: ListItem<string>[]): ListItem<string> => ({ id, value: id, children });

const TreeList = ({ renderCell = renderLabel, ...props }: TreeProps) => (
    <ScrollWrapper minContentHeight={400}>
        <ListView<string> renderItem={renderCell} {...props} />
    </ScrollWrapper>
);

const TreeTable = ({ renderCell = renderLabel, ...props }: TreeProps) => (
    <ScrollWrapper minContentHeight={400}>
        <ColumnView<string> columns={[{ id: "name", title: "Name", renderCell }]} {...props} />
    </ScrollWrapper>
);

const release = branch("release", [branch("docs", [leaf("guide")]), leaf("tests")]);
const mail = branch("mail", [leaf("inbox")]);
const folders = [release, mail];

const toggle = (name: string): Promise<void> => userEvent.click(expanderNamed(name));

describe.skipIf(future.v3KeptExpandedIds)("onExpandedChange without future.v3KeptExpandedIds", () => {
    it("warns once in development that it left out ids of expandedIds", async () => {
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        await render(<TreeList items={folders} defaultExpandedIds={["release", "docs"]} />);
        await toggle("mail");
        expect(stderr).not.toHaveBeenCalled();
        await toggle("release");
        expect(stderr).toHaveBeenCalledOnce();
        await render(<TreeList items={folders} defaultExpandedIds={["docs"]} />);
        expect(stderr).toHaveBeenCalledOnce();
    });
});

describe.each([
    ["ListView", TreeList, Gtk.AccessibleRole.LIST_ITEM],
    ["ColumnView", TreeTable, Gtk.AccessibleRole.ROW],
])("%s tree", (_name, Tree, role) => {
    const HeldTree = ({ initialIds, onExpandedChange, ...props }: HeldTreeProps) => {
        const [expandedIds, setExpandedIds] = useState(initialIds);

        return (
            <Tree
                {...props}
                expandedIds={expandedIds}
                onExpandedChange={(ids) => {
                    setExpandedIds(ids);
                    onExpandedChange?.(ids);
                }}
            />
        );
    };

    describe.runIf(future.v3KeptExpandedIds)("expansion with future.v3KeptExpandedIds", () => {
        it("expands the rows inside a row again that collapses and expands", async () => {
            const onExpandedChange = vi.fn();

            await render(
                <HeldTree items={folders} initialIds={["release", "docs"]} onExpandedChange={onExpandedChange} />,
            );

            await toggle("release");
            expect(onExpandedChange).toHaveBeenLastCalledWith(["docs"]);
            expect(screen.queryByText("docs")).toBeNull();
            await toggle("release");
            expect(onExpandedChange).toHaveBeenLastCalledWith(["docs", "release"]);
            expect(onExpandedChange).toHaveBeenCalledTimes(2);
            expect(screen.getByText("guide")).toBeVisible();
        });

        it("keeps the rows of defaultExpandedIds inside a collapsed row expanded", async () => {
            await render(<Tree items={folders} defaultExpandedIds={["docs", "mail"]} />);
            await toggle("release");
            expect(screen.getByText("guide")).toBeVisible();
            await toggle("release");
            await toggle("release");
            expect(screen.getByText("guide")).toBeVisible();
            expect(screen.getByText("inbox")).toBeVisible();
        });

        it("expands a row of expandedIds that loads later, also after the user expanded another", async () => {
            const onExpandedChange = vi.fn();

            const tree = (items: ListItem<string>[]) => (
                <HeldTree items={items} initialIds={["release", "docs"]} onExpandedChange={onExpandedChange} />
            );

            const { rerender } = await render(tree([{ ...leaf("release"), isExpandable: true }, mail]));
            expect(onExpandedChange).not.toHaveBeenCalled();
            await toggle("mail");
            expect(onExpandedChange).toHaveBeenLastCalledWith(["release", "docs", "mail"]);
            await rerender(tree(folders));
            expect(screen.getByText("guide")).toBeVisible();
            expect(screen.getByText("inbox")).toBeVisible();
        });

        it("keeps the id of a removed row and expands the row again when it returns", async () => {
            const onExpandedChange = vi.fn();

            const tree = (items: ListItem<string>[]) => (
                <HeldTree items={items} initialIds={["release", "mail"]} onExpandedChange={onExpandedChange} />
            );

            const { rerender } = await render(tree(folders));
            await rerender(tree(folders.slice(0, 1)));
            await rerender(tree(folders));
            expect(screen.getByText("inbox")).toBeVisible();
            expect(onExpandedChange).not.toHaveBeenCalled();
        });

        it("reports every row that expands or collapses before the next render", async () => {
            const onExpandedChange = vi.fn();

            await render(
                <HeldTree items={folders} initialIds={["docs", "mail"]} onExpandedChange={onExpandedChange} />,
            );

            await act(() => {
                listRowByName("release").setExpanded(true);
                listRowByName("mail").setExpanded(false);
            });

            expect(onExpandedChange).toHaveBeenLastCalledWith(["docs", "release"]);
            expect(screen.getByText("guide")).toBeVisible();
            expect(screen.queryByText("inbox")).toBeNull();
        });
    });

    describe.skipIf(future.v3KeptExpandedIds)("expansion without future.v3KeptExpandedIds", () => {
        it("reports only the rows that show expanded", async () => {
            const onExpandedChange = vi.fn();

            await render(
                <HeldTree items={folders} initialIds={["release", "docs"]} onExpandedChange={onExpandedChange} />,
            );

            await toggle("release");
            expect(onExpandedChange).toHaveBeenLastCalledWith([]);
            await toggle("release");
            expect(onExpandedChange).toHaveBeenLastCalledWith(["release"]);
            expect(screen.queryByText("guide")).toBeNull();
        });
    });

    describe("selection inside a collapsed row", () => {
        const items = [branch("work", [leaf("github")]), leaf("mail")];
        const selectedIds = ["github"];

        it("is reported as cleared both at mount and when expandedIds collapses the row", async () => {
            const onSelectionChanged = vi.fn();

            const tree = (expandedIds: string[]) => (
                <Tree
                    items={items}
                    selectedIds={selectedIds}
                    onSelectionChanged={onSelectionChanged}
                    expandedIds={expandedIds}
                />
            );

            const { unmount } = await render(tree([]));
            expect(onSelectionChanged.mock.calls).toEqual([[[]]]);
            await unmount();
            onSelectionChanged.mockClear();
            const { rerender } = await render(tree(["work"]));
            expect(onSelectionChanged).not.toHaveBeenCalled();
            await rerender(tree([]));
            expect(onSelectionChanged.mock.calls).toEqual([[[]]]);
        });

        it("is reported as cleared when selectedIds lists it while another row or none was selected", async () => {
            const onSelectionChanged = vi.fn();

            const tree = (ids: string[]) => (
                <Tree items={items} selectedIds={ids} onSelectionChanged={onSelectionChanged} expandedIds={[]} />
            );

            const { rerender } = await render(tree([]));
            await rerender(tree(selectedIds));
            expect(onSelectionChanged.mock.calls).toEqual([[[]]]);
            await rerender(tree(["mail"]));
            await rerender(tree(selectedIds));
            expect(onSelectionChanged.mock.calls).toEqual([[[]], [[]]]);
        });

        it("leaves the other selected rows when the user collapses the row, and stays cleared", async () => {
            const onSelectionChanged = vi.fn();

            await render(
                <Tree
                    items={items}
                    selectionMode={Gtk.SelectionMode.MULTIPLE}
                    defaultSelectedIds={["github", "mail"]}
                    onSelectionChanged={onSelectionChanged}
                    defaultExpandedIds={["work"]}
                />,
            );

            await toggle("work");
            expect(onSelectionChanged.mock.calls).toEqual([[["mail"]]]);
            await toggle("work");
            expect(onSelectionChanged).toHaveBeenCalledOnce();
        });

        it("stays when expandedIds expands the row again that the user collapsed", async () => {
            const onSelectionChanged = vi.fn();

            await render(
                <Tree
                    items={items}
                    defaultSelectedIds={selectedIds}
                    onSelectionChanged={onSelectionChanged}
                    expandedIds={["work"]}
                />,
            );

            await toggle("work");
            expect(screen.queryAllByRole(role, { selected: true })).toHaveLength(1);
            expect(onSelectionChanged).not.toHaveBeenCalled();
        });
    });

    it.each(["release", "tests", "guide"])(
        "keeps the focus and the selection in %s when its branch moves",
        async (name) => {
            const onSelectionChanged = vi.fn();
            const expandedIds = ["release", "docs", "mail"];
            const others = [mail, leaf("notes")];
            const selectedIds = [name];

            const tree = (items: ListItem<string>[]) => (
                <Tree
                    items={items}
                    expandedIds={expandedIds}
                    selectedIds={selectedIds}
                    onSelectionChanged={onSelectionChanged}
                    renderCell={renderEntry}
                />
            );

            const { rerender } = await render(tree([release, ...others]));
            await userEvent.type(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name }), "a");
            onSelectionChanged.mockClear();
            await rerender(tree([...others, release]));
            await userEvent.keyboard("b");
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name })).toHaveDisplayValue("ab");
            expect(onSelectionChanged).not.toHaveBeenCalled();
        },
    );
});
