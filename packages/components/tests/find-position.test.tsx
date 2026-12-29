import type { ListItem, ListSection } from "@gtkx/components";
import type { ReactNode } from "react";
import { ColumnView, findPosition, GridView, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListView, GtkNoSelection, GtkStringList } from "@gtkx/jsx/gtk";
import { act, render, screen } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";
import { treeBranch, treeLeaf } from "./helpers/trees.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

const views: [string, (ref: (view: View | null) => void, items: ListItem<{ name: string }>[]) => ReactNode][] = [
    ["ListView", (ref, items) => <ListView ref={ref} items={items} renderItem={renderName} />],
    ["GridView", (ref, items) => <GridView ref={ref} items={items} renderItem={renderName} maxColumns={1} />],
    [
        "ColumnView",
        (ref, items) => (
            <ColumnView ref={ref} items={items} columns={[{ id: "name", title: "Name", renderCell: renderName }]} />
        ),
    ],
];

const renderName = ({ item }: { item: { name: string } }): ReactNode => <GtkLabel>{item.name}</GtkLabel>;

const rows = (count: number): ListItem<{ name: string }>[] =>
    Array.from({ length: count }, (_, index) => treeLeaf(`row ${String(index)}`));

describe("findPosition", () => {
    it.each(views)("finds the row of an id in a %s, for its view to scroll to", async (_name, draw) => {
        const shown: { view: View | null } = { view: null };

        await render(
            <ScrollWrapper minContentHeight={300} maxContentHeight={300}>
                {draw((view) => {
                    shown.view = view;
                }, rows(2000))}
            </ScrollWrapper>,
        );

        const { view } = shown;

        if (view === null) {
            throw new TypeError("Expected the component to render its view");
        }

        expect(findPosition(view, "row 1500")).toBe(1500);
        expect(findPosition(view, "row 2000")).toBe(Gtk.INVALID_LIST_POSITION);

        await act(() => {
            if (view instanceof Gtk.ColumnView) {
                view.scrollTo(findPosition(view, "row 1500"), null, Gtk.ListScrollFlags.NONE, null);
            } else {
                view.scrollTo(findPosition(view, "row 1500"), Gtk.ListScrollFlags.NONE, null);
            }
        });

        expect(await screen.findByText("row 1500")).toBeVisible();
    });

    it("counts the rows a tree shows and the rows of the sections before", async () => {
        const ref = createRef<Gtk.ListView>();

        const tree = [
            treeBranch("a", [treeLeaf("a0"), treeLeaf("a1")]),
            treeBranch("b", [treeLeaf("b0")]),
            treeLeaf("c"),
        ];

        const sections: ListSection<string, { name: string }>[] = [
            { id: "first", value: "First", data: [treeLeaf("x"), treeLeaf("y")] },
            { id: "second", value: "Second", data: [treeLeaf("z")] },
        ];

        const { rerender } = await render(
            <ListView ref={ref} items={tree} expandedIds={["a"]} renderItem={renderName} />,
        );

        const view = ref.current;

        if (view === null) {
            throw new TypeError("Expected the component to render its view");
        }

        expect(findPosition(view, "a1")).toBe(2);
        expect(findPosition(view, "b")).toBe(3);
        expect(findPosition(view, "b0")).toBe(Gtk.INVALID_LIST_POSITION);

        await rerender(
            <ListView
                ref={ref}
                sections={sections}
                renderItem={renderName}
                renderHeader={({ section }) => <GtkLabel>{section}</GtkLabel>}
            />,
        );

        expect(findPosition(view, "z")).toBe(2);
    });

    it("throws for a view that no list component renders", async () => {
        const ref = createRef<Gtk.ListView>();
        await render(<GtkListView ref={ref} model={<GtkNoSelection model={<GtkStringList strings={["a"]} />} />} />);
        const view = ref.current;

        if (view === null) {
            throw new TypeError("Expected the view to render");
        }

        expect(() => findPosition(view, "a")).toThrow();
    });
});
