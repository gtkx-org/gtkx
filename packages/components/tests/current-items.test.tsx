import { ColumnView, DropDown, GridView, type ListItem, ListView } from "@gtkx/components";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { createContext, type ReactNode, use } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type Notes = Readonly<Record<string, string>>;
type DrawTitle = (id: string, index?: number) => ReactNode;

type Drawing = {
    notes: Notes;
    items: ListItem<string>[];
    drawTitle: DrawTitle;
};

const NotesContext = createContext<Notes>({});
const drawn: string[] = [];

const getTitle = (notes: Notes, id: string): string => {
    const title = notes[id];

    if (title === undefined) {
        throw new Error(`No note ${id}`);
    }

    drawn.push(title);

    return title;
};

const toItems = (ids: string[]): ListItem<string>[] => ids.map((id) => ({ id, value: id }));
const NoteTitle = ({ id }: { id: string }): ReactNode => <GtkLabel label={getTitle(use(NotesContext), id)} />;

const drawTree = ({ notes, drawTitle }: Drawing): ReactNode => (
    <ListView
        items={[{ id: "root", value: null, children: toItems(Object.keys(notes)) }]}
        expandedIds={["root"]}
        renderItem={({ item }: { item: string | null }) =>
            item === null ? <GtkLabel label="Notes" /> : drawTitle(item)
        }
    />
);

const drawHeaders = ({ notes, drawTitle }: Drawing): ReactNode => (
    <ListView
        sections={Object.keys(notes).map((id) => ({ id, value: id, data: [{ id: `${id}-body`, value: "Body" }] }))}
        renderHeader={({ section }: { section: string }) => drawTitle(section)}
        renderItem={({ item }: { item: string }) => <GtkLabel label={item} />}
    />
);

const drawRowProps = ({ notes, items }: Drawing): ReactNode => (
    <ListView
        items={items}
        rowProps={({ item }) => ({ accessibleLabel: getTitle(notes, item) })}
        renderItem={({ item }) => <GtkLabel label={item} />}
    />
);

const drawColumnRowProps = ({ notes, items }: Drawing): ReactNode => (
    <ColumnView
        items={items}
        rowProps={({ item }) => ({ accessibleLabel: getTitle(notes, item) })}
        columns={[{ id: "id", title: "Note", renderCell: ({ item }) => <GtkLabel label={item} /> }]}
    />
);

const VIEWS: [name: string, draw: (drawing: Drawing) => ReactNode][] = [
    ["ListView", ({ items, drawTitle }) => <ListView items={items} renderItem={({ item }) => drawTitle(item)} />],
    ["GridView", ({ items, drawTitle }) => <GridView items={items} renderItem={({ item }) => drawTitle(item)} />],
    [
        "ColumnView",
        ({ items, drawTitle }) => (
            <ColumnView
                items={items}
                columns={[{ id: "title", title: "Title", renderCell: ({ item }) => drawTitle(item) }]}
            />
        ),
    ],
    [
        "DropDown",
        ({ items, drawTitle }) => (
            <DropDown items={items} selectedId="milk" renderItem={({ item }) => drawTitle(item)} />
        ),
    ],
    ["tree ListView", drawTree],
];

beforeEach(() => {
    drawn.length = 0;
});

describe("a list whose items and renderer change together", () => {
    const drawNotes = (
        [, draw]: (typeof VIEWS)[number],
        notes: Notes,
        drawTitle: DrawTitle = (id) => <GtkLabel label={getTitle(notes, id)} />,
    ): ReactNode => (
        <NotesContext value={notes}>
            <ScrollWrapper>{draw({ notes, items: toItems(Object.keys(notes)), drawTitle })}</ScrollWrapper>
        </NotesContext>
    );

    it.each([
        ...VIEWS,
        ["section headers", drawHeaders] as const,
        ["rowProps of ListView", drawRowProps] as const,
        ["rowProps of ColumnView", drawColumnRowProps] as const,
    ])("draws only the items of the new render: %s", async (...view) => {
        const { rerender } = await render(drawNotes(view, { tea: "Tea", milk: "Milk" }));
        expect(drawn).toContain("Milk");
        drawn.length = 0;
        await rerender(drawNotes(view, { milk: "Oat milk" }));
        expect(new Set(drawn)).toEqual(new Set(["Oat milk"]));
    });

    it.each(VIEWS)("unmounts a removed item before its content reads the new context: %s", async (...view) => {
        const drawTitle: DrawTitle = (id) => <NoteTitle id={id} />;
        const { rerender } = await render(drawNotes(view, { tea: "Tea", milk: "Milk" }, drawTitle));
        await rerender(drawNotes(view, { milk: "Oat milk" }, drawTitle));
        expect(await screen.findAllByText("Oat milk")).not.toHaveLength(0);
        expect(screen.queryByText("Tea")).toBeNull();
    });

    const drawValues = (values: string[], draw: (value: string, args: { index: number }) => string): ReactNode => (
        <ScrollWrapper>
            <ListView
                items={values.map((value) => ({ id: value.toLowerCase(), value }))}
                renderItem={(args) => {
                    drawn.push(`${draw(args.item, args)} of ${String(values.length)}`);

                    return <GtkLabel label={args.item} />;
                }}
            />
        </ScrollWrapper>
    );

    it("draws each item once", async () => {
        const { rerender } = await render(drawValues(["Tea", "milk", "Bread"], (value) => value));
        drawn.length = 0;
        await rerender(drawValues(["Milk", "Bread"], (value) => value));
        expect(drawn).toEqual(["Milk of 2", "Bread of 2"]);
    });

    it("gives each item its index among the new items", async () => {
        const draw = (value: string, { index }: { index: number }): string => `${String(index)} ${value}`;
        const { rerender } = await render(drawValues(["Tea", "milk", "Bread"], draw));
        drawn.length = 0;
        await rerender(drawValues(["Milk", "Bread"], draw));
        expect(new Set(drawn)).toEqual(new Set(["0 Milk of 2", "1 Bread of 2"]));
    });
});
