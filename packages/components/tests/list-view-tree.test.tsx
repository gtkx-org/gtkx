import type { ExpanderDescriptions, ListItem, ListItemRenderArgs, ListRowProps } from "@gtkx/components";
import type { ReactNode } from "react";
import { ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import type { TreeName } from "./helpers/trees.js";
import { expanderCount, expanderNamed, listRowByName } from "./helpers/expanders.js";
import { renderListView, renderStatefulListView } from "./helpers/list-fixtures.js";
import { MountedText } from "./helpers/mounted-text.js";
import { expectRowTexts } from "./helpers/row-texts.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";
import { getSelectionModel, getTreeRow } from "./helpers/selection-model.js";
import { treeBranch, treeLeaf } from "./helpers/trees.js";

const DESCRIPTIONS: ExpanderDescriptions = { expand: "Expand", collapse: "Collapse" };

const threads: ListItem<string>[] = [
    { id: "a", value: "Alpha", children: [{ id: "a1", value: "Alpha reply" }] },
    { id: "b", value: "Beta", children: [{ id: "b1", value: "Beta reply" }] },
];

const parentWithChildren = parent([treeLeaf("Child 1"), treeLeaf("Child 2")]);
const parentWithChild = parent([treeLeaf("Child")]);

const a11yItems: ListItem<TreeName>[] = [
    { id: "parent", value: { name: "Parent" }, children: [{ ...treeLeaf("child"), shouldHideExpander: true }] },
    { id: "quiet", value: { name: "Quiet" }, shouldHideExpander: true, children: [treeLeaf("kid")] },
    treeLeaf("leaf"),
];

const branchA = (): ListItem<TreeName> =>
    treeBranch("a", [treeBranch("a0", [treeLeaf("a00"), treeLeaf("a01")]), treeLeaf("a1")]);

const branchC = (): ListItem<TreeName> => treeBranch("c", [treeLeaf("c0")]);
const nestedTree = (): ListItem<TreeName>[] => [branchA(), treeLeaf("b"), branchC()];
const shuffledTree = (): ListItem<TreeName>[] => [treeLeaf("z"), branchA(), branchC()];
const grownTree = (): ListItem<TreeName>[] => [branchA(), treeBranch("b", [treeLeaf("b0"), treeLeaf("b1")]), branchC()];

const growingTree = (leading: ListItem<TreeName>[]): ListItem<TreeName>[] => [
    ...leading,
    treeBranch("a", [treeLeaf("a0")]),
    treeLeaf("z"),
];

function parent(children: ListItem<TreeName>[]): ListItem<TreeName>[] {
    return [{ id: "parent", value: { name: "Parent" }, children }];
}

function renderDepthAndState({ item, depth, isExpanded }: ListItemRenderArgs<TreeName>): ReactNode {
    return <GtkLabel>{`${item.name}:${String(depth)}:${String(isExpanded)}`}</GtkLabel>;
}

function renderName({ item }: ListItemRenderArgs<TreeName>): ReactNode {
    return <GtkLabel>{item.name}</GtkLabel>;
}

const setRowExpandedByName = async (name: string, isExpanded: boolean): Promise<void> => {
    const row = listRowByName(name);

    await act(() => {
        row.setExpanded(isExpanded);
    });
};

const drawA11yTree = (expandedIds: string[], descriptions: ExpanderDescriptions | undefined): ReactNode => (
    <ScrollWrapper>
        <ListView
            items={a11yItems}
            renderItem={renderName}
            expandedIds={expandedIds}
            expanderDescriptions={descriptions}
        />
    </ScrollWrapper>
);

const expectNoDescription = (names: string[]): void => {
    for (const name of names) {
        expect(expanderNamed(name)).not.toHaveAccessibleDescription();
    }
};

function Threads({ rowProps }: { rowProps?: (() => ListRowProps) | undefined }): ReactNode {
    const [expandedIds, setExpandedIds] = useState<string[]>([]);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton label="Before" />
            <ListView<string>
                items={threads}
                expandedIds={expandedIds}
                onExpandedChange={setExpandedIds}
                rowProps={rowProps}
                renderItem={({ item }) => <GtkLabel label={item} />}
            />
        </GtkBox>
    );
}

describe("ListView tree expansion", () => {
    it("draws the children of the rows expandedIds lists and follows the prop without reporting it back", async () => {
        const reported: string[][] = [];
        const options = { expandedIds: ["parent"], onExpandedChange: (ids: string[]) => reported.push(ids) };
        const { ref, rerender } = await renderListView<TreeName>(parentWithChildren, options);
        await expectRowTexts(ref, ["Parent", "Child 1", "Child 2"]);
        await rerender(parentWithChildren, { ...options, expandedIds: [] });
        await expectRowTexts(ref, ["Parent"]);
        expect(listRowByName("Parent")).toHaveObjectProperty("expandable", true);
        await rerender(parentWithChildren, { ...options, expandedIds: ["parent"] });
        await expectRowTexts(ref, ["Parent", "Child 1", "Child 2"]);
        expect(reported).toEqual([]);
    });

    it.skipIf(future.v3KeptExpandedIds)("reports an expanded row that leaves the tree", async () => {
        const reported: string[][] = [];
        const options = { expandedIds: ["parent"], onExpandedChange: (ids: string[]) => reported.push(ids) };
        const { ref, rerender } = await renderListView<TreeName>(parentWithChildren, options);
        await expectRowTexts(ref, ["Parent", "Child 1", "Child 2"]);
        await rerender([treeBranch("other", [treeLeaf("kid")])], options);
        await expectRowTexts(ref, ["other"]);
        expect(reported).toEqual([[]]);
    });

    it("draws exactly one expander on each row of a single-column tree", async () => {
        const { ref } = await renderListView<TreeName>(parentWithChildren, { expandedIds: ["parent"] });
        await expectRowTexts(ref, ["Parent", "Child 1", "Child 2"]);
        expect(expanderCount()).toBe(3);
    });

    it("gives the renderer the depth and the expansion state of each row", async () => {
        const { ref } = await renderListView<TreeName>(parentWithChildren, {
            expandedIds: ["parent"],
            renderItem: renderDepthAndState,
        });

        await expectRowTexts(ref, ["Parent:0:true", "Child 1:1:undefined", "Child 2:1:undefined"]);
    });

    it("expands and collapses the row whose expander the user clicks and reports it", async () => {
        let expandedIds: string[] = [];

        const onExpandedChange = (ids: string[]): void => {
            expandedIds = ids;
        };

        const { ref } = await renderStatefulListView<TreeName>(parentWithChildren, { onExpandedChange });
        await userEvent.click(expanderNamed("Parent"));
        await expectRowTexts(ref, ["Parent", "Child 1", "Child 2"]);

        await waitFor(() => {
            expect(expandedIds).toEqual(["parent"]);
        });

        await userEvent.click(expanderNamed("Parent"));
        await expectRowTexts(ref, ["Parent"]);
    });

    it("draws every child again after repeated expand and collapse cycles", async () => {
        const { ref } = await renderStatefulListView<TreeName>(parentWithChildren, { estimatedItemHeight: 48 });

        for (let cycle = 0; cycle < 3; cycle++) {
            await setRowExpandedByName("Parent", true);
            await expectRowTexts(ref, ["Parent", "Child 1", "Child 2"]);
            await setRowExpandedByName("Parent", false);
            await expectRowTexts(ref, ["Parent"]);
        }
    });

    it("unmounts the cells of the rows a collapse hides while the test still holds those rows", async () => {
        const mounted = new Set<string>();

        const { ref } = await renderStatefulListView<TreeName>(parentWithChildren, {
            expandedIds: ["parent"],
            renderItem: ({ item }) => <MountedText text={item.name} mounted={mounted} />,
        });

        await expectRowTexts(ref, ["Parent", "Child 1", "Child 2"]);
        const rows = screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM);
        await userEvent.click(expanderNamed("Parent"));
        expect(rows.filter((row) => row.getParent() === null)).not.toEqual([]);
        expect(mounted).toEqual(new Set(["Parent"]));
    });
});

describe("ListView tree drift", () => {
    it("re-asserts expandedIds after a row collapses itself", async () => {
        const items = parentWithChild;
        const { ref, rerender } = await renderListView<TreeName>(items, { expandedIds: ["parent"] });
        await expectRowTexts(ref, ["Parent", "Child"]);

        await act(() => {
            getTreeRow(getSelectionModel(ref), 0).setExpanded(false);
        });

        await rerender(items, { expandedIds: ["parent"] });
        await expectRowTexts(ref, ["Parent", "Child"]);
    });
});

describe("ListView tree order", () => {
    it("expands nested branches and drops descendants when their parent collapses", async () => {
        const { ref, rerender } = await renderListView<TreeName>(nestedTree(), { expandedIds: [] });
        await expectRowTexts(ref, ["a", "b", "c"]);
        await rerender(nestedTree(), { expandedIds: ["a", "a0", "c"] });
        await expectRowTexts(ref, ["a", "a0", "a00", "a01", "a1", "b", "c", "c0"]);
        await rerender(nestedTree(), { expandedIds: ["a0", "c"] });
        await expectRowTexts(ref, ["a", "b", "c", "c0"]);
        await rerender(nestedTree(), { expandedIds: ["a", "a0"] });
        await expectRowTexts(ref, ["a", "a0", "a00", "a01", "a1", "b", "c"]);
    });

    it("keeps expanded descendants attached to their parent as siblings change", async () => {
        const expandedIds = ["a", "a0", "c"];
        const { ref, rerender } = await renderListView<TreeName>(nestedTree(), { expandedIds });
        await expectRowTexts(ref, ["a", "a0", "a00", "a01", "a1", "b", "c", "c0"]);
        await rerender(shuffledTree(), { expandedIds });
        await expectRowTexts(ref, ["z", "a", "a0", "a00", "a01", "a1", "c", "c0"]);
        await rerender(grownTree(), { expandedIds: ["a", "a0", "b"] });
        await expectRowTexts(ref, ["a", "a0", "a00", "a01", "a1", "b", "b0", "b1", "c"]);
    });

    it("collapses rows from the last one up, so no collapse shifts rows still waiting", async () => {
        const items = [
            treeBranch("a", [treeLeaf("a0"), treeLeaf("a1")]),
            treeBranch("b", [treeLeaf("b0"), treeLeaf("b1")]),
            treeBranch("c", [treeLeaf("c0"), treeLeaf("c1")]),
        ];

        const { ref, rerender } = await renderListView<TreeName>(items, { expandedIds: ["a", "b", "c"] });
        await expectRowTexts(ref, ["a", "a0", "a1", "b", "b0", "b1", "c", "c0", "c1"]);
        const removedAt: number[] = [];
        const model = getSelectionModel(ref);

        const handler = model.connect("items-changed", (position: number, removed: number) => {
            if (removed > 0) {
                removedAt.push(position);
            }
        });

        await rerender(items, { expandedIds: ["b"] });
        await expectRowTexts(ref, ["a", "b", "b0", "b1", "c"]);
        model.disconnect(handler);
        expect(removedAt).toEqual([7, 1]);
    });

    it("collapses the branches it shows one at a time, expands them as one change, and keeps their tree rows", async () => {
        const items = ["a", "b", "c"].map((id) => treeBranch(id, [treeLeaf(`${id}0`), treeLeaf(`${id}1`)]));
        const { ref, rerender } = await renderListView<TreeName>(items, { expandedIds: ["a", "b", "c"] });
        await expectRowTexts(ref, ["a", "a0", "a1", "b", "b0", "b1", "c", "c0", "c1"]);
        const model = getSelectionModel(ref);
        const branches = [0, 3, 6].map((position) => getTreeRow(model, position));
        const changes: number[][] = [];

        const handler = model.connect("items-changed", (position: number, removed: number, added: number) => {
            changes.push([position, removed, added]);
        });

        await rerender(items, { expandedIds: [] });
        await expectRowTexts(ref, ["a", "b", "c"]);
        expect([0, 1, 2].map((position) => getTreeRow(model, position))).toEqual(branches);
        await rerender(items, { expandedIds: ["c", "a", "b"] });
        await expectRowTexts(ref, ["a", "a0", "a1", "b", "b0", "b1", "c", "c0", "c1"]);
        model.disconnect(handler);
        expect([0, 3, 6].map((position) => getTreeRow(model, position))).toEqual(branches);

        expect(changes).toEqual([
            [7, 2, 0],
            [4, 2, 0],
            [1, 2, 0],
            [1, 2, 8],
        ]);
    });
});

describe("ListView tree structure changes", () => {
    it("shows the children a row gains and drops them again when they go away", async () => {
        const anchor = treeBranch("anchor", [treeLeaf("anchor child")]);
        const late = treeLeaf("late");
        const grown = treeBranch("late", [treeLeaf("late child")]);
        const options = { shouldExpandAll: true };
        const { ref, rerender } = await renderListView<TreeName>([anchor, late], options);
        await expectRowTexts(ref, ["anchor", "anchor child", "late"]);
        expect(listRowByName("late")).toHaveObjectProperty("expandable", false);
        await rerender([anchor, grown], options);
        await expectRowTexts(ref, ["anchor", "anchor child", "late", "late child"]);

        await waitFor(() => {
            expect(listRowByName("late")).toHaveObjectProperty("expandable", true);
        });

        await rerender([anchor, late], options);
        await expectRowTexts(ref, ["anchor", "anchor child", "late"]);
        await rerender([anchor, grown], options);
        await expectRowTexts(ref, ["anchor", "anchor child", "late", "late child"]);
    });

    it("unmounts the cells of a removed row's descendants while the test still holds their rows", async () => {
        const mounted = new Set<string>();

        const options = {
            expandedIds: ["parent"],
            renderItem: ({ item }: ListItemRenderArgs<TreeName>) => <MountedText text={item.name} mounted={mounted} />,
        };

        const { ref, rerender } = await renderListView<TreeName>([...parentWithChildren, treeLeaf("Other")], options);
        await expectRowTexts(ref, ["Parent", "Child 1", "Child 2", "Other"]);
        const rows = screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM);
        await rerender([treeLeaf("Other")], options);
        expect(rows.filter((row) => row.getParent() === null)).not.toEqual([]);
        expect(mounted).toEqual(new Set(["Other"]));
    });

    it("keeps the surviving rows expanded when the list is filtered down", async () => {
        const options = { shouldExpandAll: true };
        const full = [treeBranch("a", [treeLeaf("a0")]), treeLeaf("b"), treeBranch("c", [treeLeaf("c0")])];
        const { ref, rerender } = await renderListView<TreeName>(full, options);
        await expectRowTexts(ref, ["a", "a0", "b", "c", "c0"]);
        await rerender([treeBranch("c", [treeLeaf("c0")])], options);
        await expectRowTexts(ref, ["c", "c0"]);
        await rerender(full, options);
        await expectRowTexts(ref, ["a", "a0", "b", "c", "c0"]);
    });

    it("keeps a row expanded when its siblings move around it", async () => {
        const { ref, rerender } = await renderStatefulListView<TreeName>(growingTree([]));

        await act(() => {
            getTreeRow(getSelectionModel(ref), 0).setExpanded(true);
        });

        await expectRowTexts(ref, ["a", "a0", "z"]);
        await rerender(growingTree([treeLeaf("y")]));
        await expectRowTexts(ref, ["y", "a", "a0", "z"]);
        await rerender([treeLeaf("z"), treeBranch("a", [treeLeaf("a0")]), treeLeaf("y")]);
        await expectRowTexts(ref, ["z", "a", "a0", "y"]);
    });
});

describe("ListView tree rows that move", () => {
    it("expands and selects a moved row again by its id without reporting it", async () => {
        const reported: string[][] = [];

        const options = {
            expandedIds: ["a"],
            selected: ["a"],
            onExpandedChange: (ids: string[]) => reported.push(ids),
            onSelectionChanged: (ids: string[]) => reported.push(ids),
        };

        const branch = (id: string): ListItem<TreeName> => treeBranch(id, [treeLeaf(`${id}0`)]);
        const { ref, rerender } = await renderListView<TreeName>([branch("a"), branch("b"), treeLeaf("c")], options);
        await expectRowTexts(ref, ["a", "a0", "b", "c"]);
        await rerender([branch("b"), treeLeaf("c"), branch("a")], options);
        await expectRowTexts(ref, ["b", "c", "a", "a0"]);

        await waitFor(() => {
            expect(getSelectionModel(ref).getSelection().getNth(0)).toBe(2);
        });

        expect(reported).toEqual([]);
    });
});

describe("ListView tree rows whose children load later", () => {
    const Thread = ({ loaded }: { loaded: Promise<string[]> }): ReactNode => {
        const [expandedIds, setExpandedIds] = useState<string[]>([]);
        const [replies, setReplies] = useState<string[] | undefined>();

        const thread: ListItem<string> = {
            id: "lunch",
            value: "Lunch on Friday",
            isExpandable: true,
            children: replies?.map((reply) => ({ id: reply, value: reply })),
        };

        return (
            <ScrollWrapper>
                <ListView
                    items={[thread]}
                    expandedIds={expandedIds}
                    onExpandedChange={(ids) => {
                        setExpandedIds(ids);
                        void loaded.then(setReplies);
                    }}
                    renderItem={({ item }) => <GtkLabel>{item}</GtkLabel>}
                />
            </ScrollWrapper>
        );
    };

    it("expands a row that can expand before its children arrive, and shows them once they do", async () => {
        const replies = Promise.withResolvers<string[]>();
        await render(<Thread loaded={replies.promise} />);
        await userEvent.click(expanderNamed("Lunch on Friday"));
        expect(expanderNamed("Lunch on Friday")).toHaveAccessibleState(Gtk.AccessibleState.EXPANDED, true);

        await act(() => {
            replies.resolve(["Reply 1", "Reply 2"]);
        });

        expect(await screen.findByText("Reply 2")).toBeVisible();
        expect(expanderNamed("Reply 1")).not.toHaveAccessibleState(Gtk.AccessibleState.EXPANDED);
    });
});

describe("ListView tree expander accessibility", () => {
    it("names the expander after the row content and leaves the expanded state to GTK", async () => {
        await render(drawA11yTree(["parent"], DESCRIPTIONS));
        expect(expanderNamed("Parent")).toHaveAccessibleName("Parent");
        expect(expanderNamed("child")).toHaveAccessibleName("child");
        expect(expanderNamed("Parent")).toHaveAccessibleState(Gtk.AccessibleState.EXPANDED, true);
        expect(expanderNamed("Quiet")).toHaveAccessibleState(Gtk.AccessibleState.EXPANDED, false);
        expect(expanderNamed("leaf")).not.toHaveAccessibleState(Gtk.AccessibleState.EXPANDED);
    });

    it("describes what activating an expandable row's expander does", async () => {
        const { rerender } = await render(drawA11yTree([], DESCRIPTIONS));
        expect(expanderNamed("Parent")).toHaveAccessibleDescription("Expand");
        expect(expanderNamed("Quiet")).toHaveAccessibleDescription("Expand");
        expectNoDescription(["leaf"]);
        await rerender(drawA11yTree(["parent"], DESCRIPTIONS));
        expect(expanderNamed("Parent")).toHaveAccessibleDescription("Collapse");
    });

    it("drops the description when the wording is taken away", async () => {
        const { rerender } = await render(drawA11yTree(["parent"], DESCRIPTIONS));
        expect(expanderNamed("Parent")).toHaveAccessibleDescription("Collapse");
        await rerender(drawA11yTree(["parent"], undefined));
        expectNoDescription(["Parent", "Quiet", "child", "leaf"]);
    });
});

describe("ListView tree keyboard", () => {
    it.each([
        ["by default", undefined],
        ["when rows get rowProps", () => ({ accessibleDescription: "Thread" })],
        ["when rows are not focusable", () => ({ isFocusable: false })],
    ])("expands a thread with + %s", async (_name, rowProps) => {
        await render(<Threads rowProps={rowProps} />);
        const before = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Before" });
        before.grabFocus();
        await userEvent.tab(before);
        await userEvent.keyboard("+");
        expect(await screen.findByText("Alpha reply")).toBeVisible();
    });
});
