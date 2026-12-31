import type * as Gtk from "@gtkx/gi/gtk";
import { ColumnView, type ListItem, type ListSection, ListView } from "@gtkx/components";
import { GtkLabel, GtkScrolledWindow, GtkWindow } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../testing/tests/criticals.js";
import { countRepeatedItems, getSelectionModel, getTreeRow } from "./helpers/selection-model.js";

type Section = ListSection<string, string>;
type Entry = { id: string; section: number };

const views: [string, (sections: Section[]) => ReactNode][] = [
    ["ListView", (sections) => <ListView sections={sections} renderHeader={renderHeader} renderItem={renderText} />],
    ["ColumnView", (sections) => <ColumnView sections={sections} renderHeader={renderHeader} columns={columns} />],
];

const renderText = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;
const renderHeader = ({ section }: { section: string }): ReactNode => <GtkLabel label={section} />;

const columns = [{ id: "name", title: "Name", renderCell: renderText }];

const toRow = ({ id }: Entry): ListItem<string> => ({ id, value: id });

const toBranch = (entry: Entry): ListItem<string> => ({
    ...toRow(entry),
    children: [{ id: `${entry.id} child`, value: `${entry.id} child` }],
});

const toSections = (entries: Entry[], toItem: (entry: Entry) => ListItem<string>): Section[] =>
    [...Map.groupBy(entries, ({ section }) => section)].map(([section, members]) => ({
        id: String(section),
        value: `Section ${String(section)}`,
        data: members.map(toItem),
    }));

const numberedSections = (): Section[] =>
    Array.from({ length: 5 }, (_, section) => ({
        id: String(section),
        value: `Section ${String(section)}`,
        data: Array.from({ length: 1000 }, (_row, index) =>
            toRow({ id: `${String(section)}-${String(index)}`, section }),
        ),
    }));

const createEntryLists = (count: number): Entry[][] => {
    const lists: Entry[][] = [];
    let seed = 2;
    let serial = 0;

    const random = (): number => {
        seed = (seed * 1103515245 + 12345) % 2147483648;

        return seed / 2147483648;
    };

    const createEntry = (): Entry => {
        serial += 1;

        return { id: `row ${String(serial)}`, section: Math.floor(random() * 40) };
    };

    for (let list = 0; list < count; list++) {
        const kept = (lists.at(-1) ?? []).filter(() => random() > 0.4);
        lists.push([...kept, ...Array.from({ length: 300 - kept.length }, createEntry)]);
    }

    return lists;
};

describe.each(views)("a %s whose sections change and move in the same update", (_name, draw) => {
    it.each([
        ["rows", toRow],
        ["tree rows", toBranch],
    ])("shows their %s without a warning", async (_content, toItem) => {
        const [first = [], ...rest] = createEntryLists(4).map((entries) => toSections(entries, toItem));

        const page = (sections: Section[]): ReactNode => (
            <GtkWindow defaultHeight={600}>
                <GtkScrolledWindow>{draw(sections)}</GtkScrolledWindow>
            </GtkWindow>
        );

        const { rerender } = await render(page(first));

        const criticals = await collectCriticals(async () => {
            for (const sections of rest) {
                await rerender(page(sections));
                await screen.findAllByText(/^row \d+$/);
            }
        });

        expect(criticals).toEqual([]);
    });
});

it("never shows one row at two positions while a ListView moves a section across more than 4,096 rows", async () => {
    const viewRef = createRef<Gtk.ListView>();
    const sections = numberedSections();
    const page = (shown: Section[]): ReactNode => <ListView ref={viewRef} sections={shown} renderItem={renderText} />;
    const { rerender } = await render(page(sections));
    const model = viewRef.current?.getModel();
    const repeated: number[] = [countRepeatedItems(model)];

    model?.connect("items-changed", () => {
        repeated.push(countRepeatedItems(model));
    });

    await rerender(page([...sections.slice(4), ...sections.slice(0, 4)]));
    expect(repeated).toEqual([0, 0, 0]);
});

it("keeps the expanded rows of a section that a ListView moves across more than 4,096 rows", async () => {
    const viewRef = createRef<Gtk.ListView>();

    const sections = numberedSections().map((section) => ({
        ...section,
        data: section.data.map((item) => ({ ...item, children: [{ id: `${item.id} child`, value: "child" }] })),
    }));

    const page = (shown: Section[]): ReactNode => (
        <ListView ref={viewRef} sections={shown} defaultExpandedIds={["4-1"]} renderItem={renderText} />
    );

    const { rerender } = await render(page(sections));
    await rerender(page([...sections.slice(4), ...sections.slice(0, 4)]));
    const model = getSelectionModel(viewRef);
    expect(model.getNItems()).toBe(5001);
    expect(getTreeRow(model, 1).getExpanded()).toBe(true);
});
