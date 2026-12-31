import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { ColumnView, ComboRow, DropDown, GridView, type ListItem, type ListSection, ListView } from "@gtkx/components";
import { GtkLabel, GtkListBox } from "@gtkx/jsx/gtk";
import { render, userEvent } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { expanderNamed } from "./helpers/expanders.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";
import { countRepeatedItems } from "./helpers/selection-model.js";

type ViewProps = { items: ListItem<string>[] };

const views: [string, (props: ViewProps) => ReactNode][] = [
    ["ListView", (props) => <ListView {...props} renderItem={renderItem} />],
    ["GridView", (props) => <GridView {...props} renderItem={renderItem} />],
    ["ColumnView", (props) => <ColumnView {...props} columns={[{ id: "a", title: "A", renderCell: renderItem }]} />],
    ["DropDown", (props) => <DropDown {...props} />],
    [
        "ComboRow",
        (props) => (
            <GtkListBox>
                <ComboRow title="Note" {...props} />
            </GtkListBox>
        ),
    ],
];

const leaves = (...ids: string[]): ListItem<string>[] =>
    ids.map((id, index) => ({ id, value: `${id} ${String(index)}` }));

const renderItem = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;

const observeStderr = () => {
    const stderr = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        stderr.mockRestore();
    });

    return stderr;
};

describe.each(views)("a %s given two items with one id", (name, View) => {
    const draw = (items: ListItem<string>[]): ReactNode => (
        <ScrollWrapper>
            <View items={items} />
        </ScrollWrapper>
    );

    it("warns once per id in development, giving its own name and the id", async () => {
        const stderr = observeStderr();
        const { rerender } = await render(draw(leaves("groceries", "ideas")));
        expect(stderr).not.toHaveBeenCalled();
        await rerender(draw(leaves("groceries", "groceries", "ideas")));
        expect(stderr).toHaveBeenCalledOnce();
        const warning = String(stderr.mock.calls[0]?.[0]);
        expect(warning).toContain(name);
        expect(warning).toContain("groceries");
        await rerender(draw(leaves("groceries", "ideas", "groceries", "groceries")));
        expect(stderr).toHaveBeenCalledOnce();
        await rerender(draw(leaves("groceries", "ideas", "groceries", "ideas")));
        expect(stderr).toHaveBeenCalledTimes(2);
    });
});

it("gives each item its own row when an id has control characters", async () => {
    const viewRef = createRef<Gtk.ListView>();
    await render(<ListView ref={viewRef} items={leaves("a", "a", "1\u{1}a1\u{1}1")} renderItem={renderItem} />);
    expect(countRepeatedItems(viewRef.current?.getModel())).toBe(0);
});

describe("an id repeated across a view", () => {
    const group = (id: string, ...ids: string[]) => ({ id, value: id, data: leaves(...ids) });
    const branch = (id: string, ...ids: string[]) => ({ id, value: id, children: leaves(...ids) });

    it.each<[string, (sections: ListSection<string, string>[]) => ReactNode]>([
        ["ListView", (sections) => <ListView sections={sections} renderItem={renderItem} />],
        ["DropDown", (sections) => <DropDown sections={sections} />],
    ])("warns for two sections of a %s, and not for an item that moves between them", async (_name, draw) => {
        const stderr = observeStderr();
        const { rerender } = await render(draw([group("today", "mail"), group("later", "ideas", "notes")]));
        await rerender(draw([group("today", "mail", "ideas"), group("later", "notes")]));
        expect(stderr).not.toHaveBeenCalled();
        await rerender(draw([group("today", "mail", "ideas"), group("later", "ideas", "notes")]));
        expect(stderr).toHaveBeenCalledOnce();
    });

    it("warns for two tree branches once `expandedIds` expands both", async () => {
        const stderr = observeStderr();
        const items = [branch("work", "ideas"), branch("home", "ideas")];

        const draw = (expandedIds: string[]): ReactNode => (
            <ListView items={items} expandedIds={expandedIds} renderItem={renderItem} />
        );

        const { rerender } = await render(draw(["work"]));
        expect(stderr).not.toHaveBeenCalled();
        await rerender(draw(["home"]));
        expect(stderr).not.toHaveBeenCalled();
        await rerender(draw(["work", "home"]));
        expect(stderr).toHaveBeenCalledOnce();
    });

    it("warns for a nested item and a top-level one once the user expands the row", async () => {
        const stderr = observeStderr();
        const items = [branch("work", "ideas"), ...leaves("ideas")];
        await render(<ListView items={items} defaultExpandedIds={[]} renderItem={renderItem} />);
        expect(stderr).not.toHaveBeenCalled();
        await userEvent.click(expanderNamed("work"));
        expect(stderr).toHaveBeenCalledOnce();
    });
});
