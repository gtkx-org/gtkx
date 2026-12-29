import type {
    ColumnViewProps,
    ComboRowProps,
    DropDownProps,
    ListItem,
    ListItemRenderArgs,
    ListSection,
    ListSectionRenderer,
    ListViewProps,
} from "@gtkx/components";
import type { ReactNode, RefObject } from "react";
import { ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, Suspense, use, useState } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import { collectCriticals } from "../../testing/tests/criticals.js";
import { expanderCount, expanderNamed } from "./helpers/expanders.js";
import { MountedText } from "./helpers/mounted-text.js";
import { expectRowTexts } from "./helpers/row-texts.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";
import { getItemKeys, getSelectionModel } from "./helpers/selection-model.js";

type Named = { name: string };

type SectionedViewProps =
    | ListViewProps<string, string>
    | ColumnViewProps<string, string>
    | DropDownProps<string, string>
    | ComboRowProps<string, string>;

type ItemViewProps = {
    items: ListItem<string>[];
    renderItem: () => null;
    columns: [];
};

type ListDraw = {
    groups: ListSection<string, Named>[];
    expandedIds: string[];
    selectedIds?: string[] | undefined;
};

type ListHandlers = {
    onExpandedChange?: ((ids: string[]) => void) | undefined;
    onSelectionChanged?: ((ids: string[]) => void) | undefined;
};

type ListFixture = {
    ref: RefObject<Gtk.ListView | null>;
    to: (next: ListDraw) => Promise<void>;
};

const firstSection: ListSection<string, Named> = {
    id: "s1",
    value: "One",
    data: [branch("p1", "Parent 1", [leaf("c1", "Child 1"), leaf("c2", "Child 2")]), leaf("x1", "Solo 1")],
};

const secondSection: ListSection<string, Named> = {
    id: "s2",
    value: "Two",
    data: [leaf("x2", "Solo 2"), branch("p2", "Parent 2", [leaf("c3", "Child 3")])],
};

const mirrorSection: ListSection<string, Named> = {
    id: "s3",
    value: "Three",
    data: [branch("p3", "Parent 3", [leaf("c4", "Child 4")]), leaf("x3", "Solo 3")],
};

const sections = [firstSection, secondSection];
const firstSectionOnly = [firstSection];
const secondSectionOnly = [secondSection];
const firstExpandedRows = ["H:One", "Parent 1", "Child 1", "Child 2", "Solo 1", "H:Two", "Solo 2", "Parent 2"];
const collapsedRows = ["H:One", "Parent 1", "Solo 1", "H:Two", "Solo 2", "Parent 2"];
const secondExpandedRows = [...collapsedRows, "Child 3"];
const secondOnlyRows = ["H:Two", "Solo 2", "Parent 2", "Child 3"];
const soloSectionRows = ["H:One", "Parent 1", "Child 1", "Child 2", "Solo 1"];
const mirrorExpandedRows = ["H:Three", "Parent 3", "Child 4", "Solo 3"];
const secondSoloPosition = 2;

function leaf(id: string, name: string): ListItem<Named> {
    return { id, value: { name } };
}

function branch(id: string, name: string, children: ListItem<Named>[]): ListItem<Named> {
    return { id, value: { name }, children };
}

function numberedSections(name: string, count: number): ListSection<string, Named>[] {
    return Array.from({ length: count }, (_, section) => {
        const id = `${name} ${String(section)}`;

        return {
            id,
            value: id,
            data: Array.from({ length: 1000 }, (_, row) => leaf(`${id} ${String(row)}`, `${id} ${String(row)}`)),
        };
    });
}

function renderItem({ item }: ListItemRenderArgs<Named>): ReactNode {
    return <GtkLabel>{item.name}</GtkLabel>;
}

function renderHeader({ section }: { section: string }): ReactNode {
    return <GtkLabel>{`H:${section}`}</GtkLabel>;
}

function StatefulHeader({ section }: { section: string }): ReactNode {
    const [initial] = useState(section);

    return <GtkLabel>{`H:${section}:${initial}`}</GtkLabel>;
}

const drawList = (ref: RefObject<Gtk.ListView | null>, draw: ListDraw, handlers: ListHandlers): ReactNode => (
    <ScrollWrapper minContentHeight={500}>
        <ListView<Named, string>
            ref={ref}
            sections={draw.groups}
            expandedIds={draw.expandedIds}
            selectedIds={draw.selectedIds}
            selectionMode={Gtk.SelectionMode.MULTIPLE}
            onExpandedChange={handlers.onExpandedChange}
            onSelectionChanged={handlers.onSelectionChanged}
            renderItem={renderItem}
            renderHeader={renderHeader}
        />
    </ScrollWrapper>
);

const renderFixture = async (draw: ListDraw, handlers: ListHandlers = {}): Promise<ListFixture> => {
    const ref = createRef<Gtk.ListView>();
    const { rerender } = await render(drawList(ref, draw, handlers));

    return {
        ref,
        to: async (next) => {
            await rerender(drawList(ref, next, handlers));
        },
    };
};

const selectedPositions = (ref: RefObject<Gtk.ListView | null>): number[] => {
    const model = ref.current?.getModel();

    if (!(model instanceof Gtk.MultiSelection)) {
        throw new TypeError("Expected the list to have a multi selection");
    }

    const selection = model.getSelection();

    return Array.from({ length: Number(selection.getSize()) }, (_, entry) => selection.getNth(entry));
};

function StatefulSections({ listRef }: { listRef: RefObject<Gtk.ListView | null> }): ReactNode {
    const [expandedIds, setExpandedIds] = useState<string[]>([]);

    return drawList(listRef, { groups: sections, expandedIds }, { onExpandedChange: setExpandedIds });
}

describe("ListView sections", () => {
    it("accepts an empty source and switches between section and item renderers", async () => {
        expectTypeOf<ItemViewProps & { sections: ListSection<string, string>[] }>().not.toExtend<SectionedViewProps>();

        expectTypeOf<
            ItemViewProps & { renderHeader: ListSectionRenderer<string> }
        >().not.toExtend<SectionedViewProps>();

        expectTypeOf<{
            renderItem: () => null;
            columns: [];
            renderHeader: () => null;
        }>().not.toExtend<SectionedViewProps>();

        expectTypeOf<{
            renderItem: () => null;
            columns: [];
            sections: undefined;
            renderHeader: () => null;
        }>().not.toExtend<SectionedViewProps>();

        expectTypeOf<"children">().not.toExtend<keyof ColumnViewProps>();
        const ref = createRef<Gtk.ListView>();

        const { rerender } = await render(
            <ListView ref={ref} items={undefined} sections={undefined} renderHeader={null} renderItem={renderItem} />,
        );

        expect(ref.current?.getModel()).toHaveObjectProperty("nItems", 0);

        await rerender(
            <ListView
                ref={ref}
                sections={[{ id: "group", value: { title: "Group" }, data: [leaf("one", "One")] }]}
                renderItem={({ item }) => <GtkLabel>{item.name}</GtkLabel>}
                renderHeader={({ section }) => <GtkLabel>{section.title}</GtkLabel>}
            />,
        );

        await expectRowTexts(ref, ["Group", "One"]);
        await rerender(<ListView ref={ref} items={[leaf("two", "Two")]} renderItem={renderItem} />);
        await expectRowTexts(ref, ["Two"]);
        await rerender(<ListView ref={ref} renderItem={renderItem} />);
        await expectRowTexts(ref, []);
        expect(ref.current?.getModel()).toHaveObjectProperty("nItems", 0);
    });

    it("shows headers whose content suspends under a boundary above the list once it resolves", async () => {
        const author = Promise.withResolvers<string>();

        const SignedHeader = ({ title }: { title: string }): ReactNode => (
            <GtkLabel>{`${use(author.promise)}: ${title}`}</GtkLabel>
        );

        await render(
            <Suspense fallback={<GtkLabel>Loading</GtkLabel>}>
                <ListView
                    sections={[{ id: "group", value: { title: "Group" }, data: [leaf("one", "One")] }]}
                    renderItem={({ item }) => <GtkLabel>{item.name}</GtkLabel>}
                    renderHeader={({ section }) => <SignedHeader title={section.title} />}
                />
            </Suspense>,
        );

        await act(() => {
            author.resolve("Ada");
        });

        expect(await screen.findByText("Ada: Group")).toBeVisible();
        expect(screen.getByText("One")).toBeVisible();
    });

    it("starts at the first section header when the sections overflow the viewport", async () => {
        const ref = createRef<Gtk.ListView>();

        const tall = ["A", "B", "C", "D"].map((name) => ({
            id: name,
            value: name,
            data: Array.from({ length: 6 }, (_, index) => leaf(`${name}${String(index)}`, `${name} ${String(index)}`)),
        }));

        await render(
            <ScrollWrapper minContentHeight={300} maxContentHeight={300}>
                <ListView ref={ref} sections={tall} renderItem={renderItem} renderHeader={renderHeader} />
            </ScrollWrapper>,
        );

        const adjustment = (): Gtk.Adjustment => {
            const value = ref.current?.getVadjustment();

            if (value == null) {
                throw new TypeError("Expected the list to scroll vertically");
            }

            return value;
        };

        await waitFor(() => {
            expect(adjustment().getUpper()).toBeGreaterThan(adjustment().getPageSize());
        });

        expect(adjustment().getValue()).toBe(0);
    });

    it("draws a header per section and models only the children as items", async () => {
        const { ref } = await renderFixture({ groups: sections, expandedIds: [] });
        await expectRowTexts(ref, collapsedRows);
        expect(ref.current?.getModel()).toHaveObjectProperty("nItems", 4);
    });

    it("does not mix up component state between reordered sections", async () => {
        const ref = createRef<Gtk.ListView>();

        const draw = (groups: ListSection<string, Named>[]): ReactNode => (
            <ScrollWrapper>
                <ListView
                    ref={ref}
                    sections={groups}
                    isFlat
                    renderItem={renderItem}
                    renderHeader={({ section }) => <StatefulHeader section={section} />}
                />
            </ScrollWrapper>
        );

        const { rerender } = await render(draw(sections));
        await expectRowTexts(ref, ["H:One:One", "Parent 1", "Solo 1", "H:Two:Two", "Solo 2", "Parent 2"]);
        await rerender(draw(sections.toReversed()));
        await expectRowTexts(ref, ["H:Two:Two", "Solo 2", "Parent 2", "H:One:One", "Parent 1", "Solo 1"]);
    });

    it("keeps a section's header when the section's first row is removed", async () => {
        const { ref, to } = await renderFixture({ groups: sections, expandedIds: [] });
        await expectRowTexts(ref, collapsedRows);
        await to({ groups: [firstSection, { ...secondSection, data: secondSection.data.slice(1) }], expandedIds: [] });
        await expectRowTexts(ref, ["H:One", "Parent 1", "Solo 1", "H:Two", "Parent 2"]);
        await to({ groups: [{ ...firstSection, data: firstSection.data.slice(1) }, secondSection], expandedIds: [] });
        await expectRowTexts(ref, ["H:One", "Solo 1", "H:Two", "Solo 2", "Parent 2"]);
    });

    it("unmounts the cells of a section it drops while the test still holds their rows", async () => {
        const mounted = new Set<string>();

        const draw = (groups: ListSection<string, Named>[]): ReactNode => (
            <ScrollWrapper minContentHeight={500}>
                <ListView<Named, string>
                    sections={groups}
                    renderItem={({ item }) => <MountedText text={item.name} mounted={mounted} />}
                    renderHeader={({ section }) => <MountedText text={`H:${section}`} mounted={mounted} />}
                />
            </ScrollWrapper>
        );

        const { rerender } = await render(draw(sections));
        const rows = await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);
        await rerender(draw(firstSectionOnly));
        expect(rows.filter((row) => row.getParent() === null)).not.toEqual([]);
        expect(mounted).toEqual(new Set(["H:One", "Parent 1", "Solo 1"]));
    });

    it("renders a header again when its section's value changes, and not for a new section around the same value", async () => {
        const ref = createRef<Gtk.ListView>();
        const headers: string[] = [];

        const renderCountedHeader = ({ section }: { section: string }): ReactNode => {
            headers.push(section);

            return <GtkLabel>{`H:${section}`}</GtkLabel>;
        };

        const draw = (groups: ListSection<string, Named>[]): ReactNode => (
            <ScrollWrapper minContentHeight={500}>
                <ListView<Named, string>
                    ref={ref}
                    sections={groups}
                    renderItem={renderItem}
                    renderHeader={renderCountedHeader}
                />
            </ScrollWrapper>
        );

        const { rerender } = await render(draw(sections));
        await expectRowTexts(ref, collapsedRows);
        headers.length = 0;
        await rerender(draw(sections.map((section) => ({ ...section }))));
        await rerender(draw([{ ...firstSection, value: "Uno" }, secondSection]));
        await expectRowTexts(ref, collapsedRows.with(0, "H:Uno"));
        expect(headers).toEqual(["Uno"]);
    });

    it("holds the rows of five sections that replace nine sections of 1,000 rows", async () => {
        const next = numberedSections("new", 5);
        const { ref, to } = await renderFixture({ groups: numberedSections("old", 9), expandedIds: [] });
        const criticals = await collectCriticals(() => to({ groups: next, expandedIds: [] }));
        expect(getItemKeys(getSelectionModel(ref))).toEqual(next.flatMap(({ data }) => data.map(({ id }) => id)));
        expect(criticals).toEqual([]);
    });

    it("selects the row named by selectedIds once a section arrives", async () => {
        const from = { groups: firstSectionOnly, expandedIds: ["p1"], selectedIds: ["x2"] };
        const { ref, to } = await renderFixture(from);
        await to({ groups: sections, expandedIds: [], selectedIds: ["x2"] });
        await expectRowTexts(ref, collapsedRows);

        await waitFor(() => {
            expect(selectedPositions(ref)).toEqual([secondSoloPosition]);
        });
    });
});

describe("ListView sectioned trees", () => {
    it("expands the rows expandedIds lists in any section", async () => {
        const { ref, to } = await renderFixture({ groups: sections, expandedIds: ["p1"] });
        await expectRowTexts(ref, firstExpandedRows);
        await to({ groups: sections, expandedIds: ["p2"] });
        await expectRowTexts(ref, secondExpandedRows);
        expect(expanderCount()).toBe(5);
    });

    it("keeps a nested row expanded when sections arrive around it", async () => {
        const { ref, to } = await renderFixture({ groups: firstSectionOnly, expandedIds: ["p1"] });
        await expectRowTexts(ref, soloSectionRows);
        await to({ groups: sections, expandedIds: ["p1"] });
        await expectRowTexts(ref, firstExpandedRows);
        await to({ groups: [firstSection, mirrorSection], expandedIds: ["p3"] });
        await expectRowTexts(ref, ["H:One", "Parent 1", "Solo 1", ...mirrorExpandedRows]);
        await to({ groups: [mirrorSection], expandedIds: ["p3"] });
        await expectRowTexts(ref, mirrorExpandedRows);
    });

    it("keeps a later section expanded when the section before it is dropped", async () => {
        const { ref, to } = await renderFixture({ groups: sections, expandedIds: ["p2"] });
        await expectRowTexts(ref, secondExpandedRows);
        await to({ groups: secondSectionOnly, expandedIds: ["p2"] });
        await expectRowTexts(ref, secondOnlyRows);
    });

    it("collapses a nested row when expandedIds empties without reporting it back", async () => {
        const reported: string[][] = [];
        const from = { groups: firstSectionOnly, expandedIds: ["p1"] };
        const { ref, to } = await renderFixture(from, { onExpandedChange: (ids) => reported.push(ids) });
        await to({ groups: sections, expandedIds: [] });
        await expectRowTexts(ref, collapsedRows);
        expect(reported).toEqual([]);
    });

    it("expands and reports the row whose sectioned expander is clicked", async () => {
        const ref = createRef<Gtk.ListView>();
        await render(<StatefulSections listRef={ref} />);
        await userEvent.click(expanderNamed("Parent 2"));
        await expectRowTexts(ref, secondExpandedRows);
    });
});
