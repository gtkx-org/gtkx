import { ColumnView, type ListItem, type ListSection, ListView } from "@gtkx/components";
import { GtkLabel, GtkScrolledWindow, GtkWindow } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../testing/tests/criticals.js";

type Section = ListSection<string, string>;
type Entry = { id: string; section: number };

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

/** Lists of 300 rows in 40 sections. Each replaces about 40 % of the rows before it, which also moves sections. */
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

const views: [string, (sections: Section[]) => ReactNode][] = [
    ["ListView", (sections) => <ListView sections={sections} renderHeader={renderHeader} renderItem={renderText} />],
    ["ColumnView", (sections) => <ColumnView sections={sections} renderHeader={renderHeader} columns={columns} />],
];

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
