import type { ListItem, ListSection } from "@gtkx/components";
import type * as Gio from "@gtkx/gi/gio";
import type { ReactNode } from "react";
import { ColumnView, GridView, ListItemFactory, ListView } from "@gtkx/components";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwDialog,
    AdwLayout,
    AdwLayoutSlot,
    AdwMultiLayoutView,
    AdwNavigationPage,
    AdwNavigationSplitView,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkEntry, GtkLabel, GtkListView, GtkNoSelection } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { Activity, createRef, useEffect } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";
import { unfinalized, watch } from "./helpers/model-release.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type Shape = "ListView" | "GridView" | "ColumnView" | "ListView with sections";
type TreeShape = "ListView" | "ColumnView";
type Place = (view: ReactNode) => ReactNode;

const SHAPES: Shape[] = ["ListView", "GridView", "ColumnView", "ListView with sections"];
const TREE_SHAPES: TreeShape[] = ["ListView", "ColumnView"];

const leaf = (name: string): ListItem<string> => ({ id: name, value: name });
const leaves = (...names: string[]): ListItem<string>[] => names.map(leaf);

const branch = (name: string, children: string[]): ListItem<string> => ({
    ...leaf(name),
    children: leaves(...children),
});

const section = (name: string, data: ListItem<string>[]): ListSection<string, string> => ({
    id: name,
    value: name,
    data,
});

function Note({ name, log }: { name: string; log: string[] }): ReactNode {
    useEffect(() => {
        log.push(`+${name}`);

        return () => {
            log.push(`-${name}`);
        };
    }, [name, log]);

    return <GtkEntry accessibleLabel={name} />;
}

function drawView(shape: Shape, items: ListItem<string>[], log: string[], isVisible = true): ReactNode {
    const renderItem = ({ item }: { item: string }): ReactNode => <Note name={item} log={log} />;

    switch (shape) {
        case "GridView":
            return <GridView visible={isVisible} items={items} renderItem={renderItem} />;
        case "ColumnView":
            return (
                <ColumnView
                    visible={isVisible}
                    items={items}
                    columns={[{ id: "note", title: "Note", renderCell: renderItem }]}
                />
            );
        case "ListView with sections":
            return (
                <ListView
                    visible={isVisible}
                    sections={[section("Work", items)]}
                    renderItem={renderItem}
                    renderHeader={({ section: name }) => <Note name={name} log={log} />}
                />
            );
        default:
            return <ListView visible={isVisible} items={items} renderItem={renderItem} />;
    }
}

const getEntry = (name: string): Gtk.Entry => screen.getByLabelText(name, { as: Gtk.Entry });

async function expectDraft(container: Gtk.Widget, entry: Gtk.Entry): Promise<void> {
    await frames(container, 3);
    expect(entry).toBeRooted();
    expect(entry.getText()).toBe("draft");
    expect(entry.getRoot()?.getFocus()?.isAncestor(entry)).toBe(true);
}

function watchRows(): string[] {
    const entry = getEntry("a");
    const view = entry.getAncestor(Gtk.ListBase);
    const model = view instanceof Gtk.ListView || view instanceof Gtk.GridView ? view.getModel() : null;
    const item = model?.getItem(0) ?? null;

    if (item === null) {
        throw new TypeError("Expected a list with an item");
    }

    return [watch("item", item), watch("entry", entry)];
}

function watchTree(widget: Gtk.Widget | null): string[] {
    const names: string[] = [];

    if (widget !== null) {
        names.push(watch("widget", widget));

        for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
            names.push(...watchTree(child));
        }
    }

    return names;
}

const splitView =
    (isCollapsed: boolean): Place =>
    (view) => (
        <AdwNavigationSplitView
            collapsed={isCollapsed}
            showContent
            sidebar={
                <AdwNavigationPage title="Sidebar">
                    <GtkLabel>Sidebar</GtkLabel>
                </AdwNavigationPage>
            }
        >
            <AdwNavigationPage title="Notes">{view}</AdwNavigationPage>
        </AdwNavigationSplitView>
    );

const multiLayoutView =
    (layoutName: string): Place =>
    (view) => (
        <AdwMultiLayoutView layoutName={layoutName} notesSlot={view}>
            <AdwLayout name="wide">
                <GtkBox>
                    <AdwLayoutSlot id="notes" />
                </GtkBox>
            </AdwLayout>
            <AdwLayout name="narrow">
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <AdwLayoutSlot id="notes" />
                </GtkBox>
            </AdwLayout>
        </AdwMultiLayoutView>
    );

const dialog =
    (presentationMode: Adw.DialogPresentationMode): Place =>
    (view) => (
        <AdwWindow title="Main" defaultWidth={600} defaultHeight={500}>
            <AdwDialog title="Notes" contentWidth={300} contentHeight={300} presentationMode={presentationMode}>
                {view}
            </AdwDialog>
        </AdwWindow>
    );

const PLACES: [name: string, before: Place, after: Place][] = [
    ["a split view collapses", splitView(false), splitView(true)],
    ["a split view expands", splitView(true), splitView(false)],
    ["a multi-layout view changes its layout", multiLayoutView("wide"), multiLayoutView("narrow")],
    [
        "a dialog becomes a bottom sheet",
        dialog(Adw.DialogPresentationMode.FLOATING),
        dialog(Adw.DialogPresentationMode.BOTTOM_SHEET),
    ],
];

describe.each(PLACES)("a list when %s", (_name, before, after) => {
    it.each(SHAPES)("keeps the rows of a %s with their text and focus", async (shape) => {
        const log: string[] = [];
        const { rerender, container } = await render(before(drawView(shape, leaves("a", "b"), log)));
        const entry = getEntry("b");
        await userEvent.type(entry, "draft");
        const mounted = log.splice(0);
        await rerender(after(drawView(shape, leaves("a", "b"), log)));
        await expectDraft(container, entry);
        await rerender(before(drawView(shape, leaves("a", "b"), log)));
        await expectDraft(container, entry);
        expect(mounted).toContain("+b");
        expect(log).toEqual([]);
    });
});

describe("a list that hides", () => {
    it.each(SHAPES)("keeps the rows of a %s while its visible prop hides it", async (shape) => {
        const log: string[] = [];
        const { rerender } = await render(drawView(shape, leaves("a", "b"), log));
        const entry = getEntry("a");
        await userEvent.type(entry, "draft");
        log.length = 0;
        await rerender(drawView(shape, leaves("a", "b"), log, false));
        await rerender(drawView(shape, leaves("a", "b"), log));
        expect(getEntry("a")).toBe(entry);
        expect(entry.getText()).toBe("draft");
        expect(log).toEqual([]);
    });

    it.each(SHAPES)("keeps the text of the rows of a %s in a hidden Activity", async (shape) => {
        const draw = (mode: "visible" | "hidden"): ReactNode => (
            <Activity mode={mode}>{drawView(shape, leaves("a", "b"), [])}</Activity>
        );

        const { rerender } = await render(draw("visible"));
        const entry = getEntry("a");
        await userEvent.type(entry, "draft");
        await rerender(draw("hidden"));
        await rerender(draw("visible"));
        expect(getEntry("a")).toBe(entry);
        expect(entry.getText()).toBe("draft");
    });

    it.each(SHAPES)("follows the changes to the items of a %s", async (shape) => {
        const log: string[] = [];
        const { rerender } = await render(drawView(shape, leaves("a", "b", "c"), log));
        const entry = getEntry("c");
        await userEvent.type(entry, "draft");
        await rerender(drawView(shape, leaves("a", "b", "c"), log, false));
        log.length = 0;
        await rerender(drawView(shape, leaves("c", "a"), log, false));
        expect(log).toEqual(["-b"]);
        await rerender(drawView(shape, leaves("new", "c", "a"), log, false));
        await rerender(drawView(shape, leaves("new", "c", "a"), log));
        expect(getEntry("c")).toBe(entry);
        expect(entry.getText()).toBe("draft");
        expect(log.filter((line) => line === "+c" || line === "-c" || line === "+a")).toEqual([]);
        expect(getEntry("new")).toBeRooted();
    });

    it("keeps the header of a section whose first item leaves", async () => {
        const log: string[] = [];
        const { rerender } = await render(drawView("ListView with sections", leaves("a", "b"), log));
        const header = getEntry("Work");
        await userEvent.type(header, "title");
        await rerender(drawView("ListView with sections", leaves("a", "b"), log, false));
        log.length = 0;
        await rerender(drawView("ListView with sections", leaves("b"), log, false));
        await rerender(drawView("ListView with sections", leaves("b"), log));
        expect(getEntry("Work")).toBe(header);
        expect(header.getText()).toBe("title");
        expect(log).toEqual(["-a"]);
    });

    it("renders a row again whose item changes its value", async () => {
        const draw = (value: string, isVisible: boolean): ReactNode => (
            <ListView
                visible={isVisible}
                items={[{ id: "a", value }]}
                renderItem={({ item, index }) => <GtkLabel>{`${String(index)} ${item}`}</GtkLabel>}
            />
        );

        const { rerender } = await render(draw("before", true));
        const label = await screen.findByText("0 before", { as: Gtk.Label });
        await rerender(draw("before", false));
        await rerender(draw("after", false));
        expect(label.getLabel()).toBe("0 after");
        await rerender(draw("after", true));
        expect(screen.getByText("0 after")).toBe(label);
    });

    it.each(["ListView", "GridView"] as const)(
        "frees the items and widgets of the rows that leave a %s",
        async (shape) => {
            const { rerender } = await render(drawView(shape, leaves("a", "b"), []));
            await screen.findByLabelText("a");
            const names = watchRows();
            await rerender(drawView(shape, leaves("a", "b"), [], false));
            await rerender(drawView(shape, leaves("b"), [], false));
            await rerender(drawView(shape, leaves("b"), [], false));
            expect(await unfinalized(names)).toEqual([]);
        },
    );
});

describe("a ColumnView whose removed rows the test holds", () => {
    it.each<[name: string, leave: Place, isVisible: boolean]>([
        ["hides and shows", splitView(false), false],
        ["moves to another parent", splitView(true), true],
    ])("mounts none of them again when it %s", async (_name, leave, isVisible) => {
        const log: string[] = [];
        const stay = splitView(false);
        const { rerender } = await render(stay(drawView("ColumnView", leaves("a", "b", "c", "d"), log)));
        const held = screen.getAllByRole(Gtk.AccessibleRole.ROW);
        const entry = getEntry("a");
        await rerender(stay(drawView("ColumnView", leaves("a", "b", "c"), log)));
        await rerender(leave(drawView("ColumnView", leaves("a", "b", "c"), log, isVisible)));
        await rerender(leave(drawView("ColumnView", leaves("a", "b", "new"), log, isVisible)));
        await rerender(stay(drawView("ColumnView", leaves("a", "b", "new"), log)));
        expect(held.filter((row) => row.getParent() === null)).not.toEqual([]);
        expect(log.toSorted()).toEqual(["+a", "+b", "+c", "+d", "+new", "-c", "-d"]);
        expect(getEntry("a")).toBe(entry);
        expect(getEntry("new")).toBeRooted();
    });

    it("frees the widgets of a row the test lets go after the view hides and shows", async () => {
        const { rerender } = await render(drawView("ColumnView", leaves("a", "b"), []));
        const held = screen.getAllByRole(Gtk.AccessibleRole.ROW);
        await rerender(drawView("ColumnView", leaves("a"), []));
        await rerender(drawView("ColumnView", leaves("a"), [], false));
        await rerender(drawView("ColumnView", leaves("a"), []));
        const names = watchTree(held.splice(0).at(-1) ?? null);
        expect(names).not.toEqual([]);
        expect(await unfinalized(names)).toEqual([]);
    });
});

describe("the rows of a long list", () => {
    it.each(["ListView", "GridView"] as const)(
        "keep their text when a %s scrolls far away and back before the next frame",
        async (shape) => {
            const log: string[] = [];
            const names = Array.from({ length: 2000 }, (_, index) => `note ${String(index)}`);

            const { container } = await render(
                <ScrollWrapper maxContentHeight={200}>{drawView(shape, leaves(...names), log)}</ScrollWrapper>,
            );

            const entry = getEntry("note 5");
            const view = entry.getAncestor(Gtk.ListBase);
            log.length = 0;

            await act(() => {
                entry.setText("draft");

                if (view instanceof Gtk.ListView || view instanceof Gtk.GridView) {
                    view.scrollTo(1999, Gtk.ListScrollFlags.NONE, null);
                    view.scrollTo(0, Gtk.ListScrollFlags.NONE, null);
                }
            });

            await frames(container, 3);
            expect(getEntry("note 5").getText()).toBe("draft");
            expect(log).not.toContain("-note 5");
        },
    );
});

describe.each(TREE_SHAPES)("the rows of a %s", (shape) => {
    it("keep their text and focus when the first item gets children and when the last nested item goes", async () => {
        const log: string[] = [];
        const { rerender, container } = await render(drawView(shape, leaves("a", "b", "c"), log));
        const entry = getEntry("b");
        await userEvent.type(entry, "draft");
        log.length = 0;
        await rerender(drawView(shape, [leaf("a"), leaf("b"), branch("c", ["d"])], log));
        await expectDraft(container, entry);
        await rerender(drawView(shape, leaves("a", "b", "c"), log));
        await expectDraft(container, entry);
        expect(log).toEqual([]);
    });

    it("keep their text and focus when an item of a tree moves among its siblings", async () => {
        const log: string[] = [];
        const root = branch("a", ["nested"]);
        const { rerender, container } = await render(drawView(shape, [root, ...leaves("b", "c", "d")], log));
        const entry = getEntry("b");
        await userEvent.type(entry, "draft");
        log.length = 0;
        await rerender(drawView(shape, [root, ...leaves("c", "d", "b")], log));
        await expectDraft(container, entry);
        await rerender(drawView(shape, [root, ...leaves("b", "c", "d")], log));
        await expectDraft(container, entry);
        expect(log).toEqual([]);
    });

    it("keep their state while the change also adds, removes and moves items", async () => {
        const log: string[] = [];
        const { rerender, container } = await render(drawView(shape, leaves("a", "b", "c", "d"), log));
        const entry = getEntry("c");
        await userEvent.type(entry, "draft");
        log.length = 0;
        await rerender(drawView(shape, [branch("new", ["child"]), leaf("d"), leaf("c"), leaf("a")], log));
        await expectDraft(container, entry);
        expect(log.toSorted()).toEqual(["+new", "-b"]);
    });
});

describe("a list that turns into a tree", () => {
    it("keeps the rows of a ColumnView while the test holds the rows they replaced", async () => {
        const nested = [leaf("a"), branch("b", ["c"])];
        const draw = (place: Place, items: ListItem<string>[]): ReactNode => place(drawView("ColumnView", items, []));
        const { rerender, container } = await render(draw(splitView(false), leaves("a", "b")));
        const held = await screen.findAllByRole(Gtk.AccessibleRole.ROW);
        const entry = getEntry("a");
        await userEvent.type(entry, "draft");

        for (const items of [nested, leaves("a", "b"), nested]) {
            await rerender(draw(splitView(false), items));
            held.push(...screen.getAllByRole(Gtk.AccessibleRole.ROW));
            await rerender(draw(splitView(true), items));
            await rerender(draw(splitView(false), items));
        }

        await expectDraft(container, entry);
        expect(held.some((row) => entry.isAncestor(row))).toBe(true);
    });

    it("keeps its rows when an item becomes expandable", async () => {
        const log: string[] = [];
        const { rerender, container } = await render(drawView("ListView", leaves("a", "b"), log));
        const entry = getEntry("a");
        await userEvent.type(entry, "draft");
        log.length = 0;
        await rerender(drawView("ListView", [{ ...leaf("a"), isExpandable: true }, leaf("b")], log));
        await expectDraft(container, entry);
        await rerender(drawView("ListView", leaves("a", "b"), log));
        await expectDraft(container, entry);
        expect(log).toEqual([]);
    });

    it("keeps the rows and headers of every section", async () => {
        const log: string[] = [];

        const draw = (work: ListItem<string>[]): ReactNode => (
            <ListView
                sections={[section("Work", work), section("Home", leaves("c", "d"))]}
                renderItem={({ item }) => <Note name={item} log={log} />}
                renderHeader={({ section: name }) => <Note name={name} log={log} />}
            />
        );

        const { rerender, container } = await render(draw(leaves("a", "b")));
        const [entry, header] = [getEntry("d"), getEntry("Home")];
        await userEvent.type(header, "title");
        await userEvent.type(entry, "draft");
        log.length = 0;
        await rerender(draw([branch("a", ["a1"]), leaf("b")]));
        await expectDraft(container, entry);
        await rerender(draw(leaves("a", "b")));
        await expectDraft(container, entry);
        expect(header.getText()).toBe("title");
        expect(log).toEqual([]);
    });

    it("stays where the user scrolled it", async () => {
        const items = leaves(...Array.from({ length: 200 }, (_, index) => String(index)));
        const ref = createRef<Gtk.ListView>();

        const draw = (shown: ListItem<string>[]): ReactNode => (
            <ScrollWrapper maxContentHeight={200}>
                <ListView ref={ref} items={shown} renderItem={({ item }) => <Note name={item} log={[]} />} />
            </ScrollWrapper>
        );

        const { rerender, container } = await render(draw(items));

        await act(() => {
            ref.current?.scrollTo(100, Gtk.ListScrollFlags.FOCUS, null);
        });

        await frames(container, 5);
        const entry = getEntry("100");
        await userEvent.type(entry, "draft");
        await frames(container, 5);
        const before = ref.current?.getVadjustment()?.getValue() ?? 0;
        await rerender(draw([branch("0", ["child"]), ...items.slice(1)]));
        await expectDraft(container, entry);
        expect(before).toBeGreaterThan(0);
        expect(Math.abs((ref.current?.getVadjustment()?.getValue() ?? 0) - before)).toBeLessThan(200);
    });
});

describe("the cells of a ListItemFactory", () => {
    it("stay with their items while the view of a GTK model is hidden", async () => {
        const model = Gtk.StringList.new(["a", "b", "c"]);
        const log: string[] = [];

        const draw = (isVisible: boolean): ReactNode => (
            <GtkListView
                visible={isVisible}
                model={<GtkNoSelection model={model} />}
                factory={
                    <ListItemFactory
                        itemClass={Gtk.StringObject}
                        renderItem={({ item }) => <Note name={item.getString()} log={log} />}
                    />
                }
            />
        );

        const { rerender } = await render(draw(true));
        const entry = getEntry("c");
        await userEvent.type(entry, "draft");
        await rerender(draw(false));
        log.length = 0;

        await act(() => {
            model.remove(0);
        });

        expect(log).toEqual(["-a"]);
        await rerender(draw(true));
        expect(getEntry("c")).toBe(entry);
        expect(entry.getText()).toBe("draft");
        expect(log).toEqual(["-a"]);
    });

    it("go once the view shows another model", async () => {
        const log: string[] = [];

        const draw = (model: Gio.ListModel, isVisible: boolean): ReactNode => (
            <GtkListView
                visible={isVisible}
                model={<GtkNoSelection model={model} />}
                factory={
                    <ListItemFactory
                        itemClass={Gtk.StringObject}
                        renderItem={({ item }) => <Note name={item.getString()} log={log} />}
                    />
                }
            />
        );

        const { rerender } = await render(draw(Gtk.StringList.new(["a"]), true));
        await rerender(draw(Gtk.StringList.new(["a"]), false));
        const other = Gtk.StringList.new(["b"]);
        await rerender(draw(other, false));
        await rerender(draw(other, true));
        expect(log).toEqual(["+a", "-a", "+b"]);
    });
});
