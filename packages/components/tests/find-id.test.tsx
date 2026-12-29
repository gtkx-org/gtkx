import type { ListSection } from "@gtkx/components";
import type { ReactNode } from "react";
import { ColumnView, findId, GridView, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListView, GtkNoSelection, GtkStringList } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";
import { treeBranch, treeLeaf, type TreeName } from "./helpers/trees.js";

type Opened = (id: string | null) => void;
type ShowsProps = { onOpen: Opened };

const shows = [treeBranch("first", [treeLeaf("first/1"), treeLeaf("first/2")]), treeBranch("second", [])];

const views: [string, string, (props: ShowsProps) => ReactNode][] = [
    [
        "ListView",
        "second",
        ({ onOpen }) => (
            <ListView
                accessibleLabel="Shows"
                items={shows}
                expandedIds={["first"]}
                renderItem={renderName}
                onActivate={(position, view) => onOpen(findId(view, position))}
            />
        ),
    ],
    [
        "GridView",
        "first",
        ({ onOpen }) => (
            <GridView
                accessibleLabel="Shows"
                items={shows}
                renderItem={renderName}
                onActivate={(position, view) => onOpen(findId(view, position))}
            />
        ),
    ],
    [
        "ColumnView",
        "second",
        ({ onOpen }) => (
            <ColumnView
                accessibleLabel="Shows"
                items={shows}
                expandedIds={["first"]}
                columns={[{ id: "name", title: "Name", renderCell: renderName }]}
                onActivate={(position, view) => onOpen(findId(view, position))}
            />
        ),
    ],
];

const renderName = ({ item }: { item: TreeName }): ReactNode => <GtkLabel>{item.name}</GtkLabel>;

describe("findId", () => {
    it.each(views)("names the item of the row that the user activates in a %s", async (_name, id, Shows) => {
        const onOpen = vi.fn<Opened>();

        await render(
            <ScrollWrapper>
                <Shows onOpen={onOpen} />
            </ScrollWrapper>,
        );

        await userEvent.dblClick(await screen.findByText(id));
        expect(onOpen.mock.calls).toEqual([[id]]);
    });

    it("counts the rows of the sections before, and finds nothing past the last row", async () => {
        const ref = createRef<Gtk.ListView>();

        const sections: ListSection<string, TreeName>[] = [
            { id: "one", value: "One", data: [treeLeaf("x"), treeLeaf("y")] },
            { id: "two", value: "Two", data: [treeLeaf("z")] },
        ];

        await render(
            <ListView
                ref={ref}
                sections={sections}
                renderItem={renderName}
                renderHeader={({ section }) => <GtkLabel>{section}</GtkLabel>}
            />,
        );

        const view = ref.current;

        if (view === null) {
            throw new TypeError("Expected the component to render its view");
        }

        expect([0, 1, 2, 3, Gtk.INVALID_LIST_POSITION].map((position) => findId(view, position))).toEqual([
            "x",
            "y",
            "z",
            null,
            null,
        ]);
    });

    it("throws for a view that no list component renders", async () => {
        const ref = createRef<Gtk.ListView>();
        await render(<GtkListView ref={ref} model={<GtkNoSelection model={<GtkStringList strings={["a"]} />} />} />);
        const view = ref.current;

        if (view === null) {
            throw new TypeError("Expected the view to render");
        }

        expect(() => findId(view, 0)).toThrow();
    });
});
