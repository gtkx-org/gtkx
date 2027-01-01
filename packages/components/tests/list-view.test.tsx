import type { ListItem, ListItemRenderer } from "@gtkx/components";
import type { ReactNode } from "react";
import { GridView, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel, GtkPaned, GtkScrolledWindow, GtkWindow } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { Activity, createRef, type RefObject, Suspense, use, useEffect, useState } from "react";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { collectCriticals } from "../../testing/tests/criticals.js";
import {
    asCollectionView,
    expectFiltering,
    expectLargeReordering,
    expectReordering,
} from "./helpers/collection-view.js";
import { expanderCount } from "./helpers/expanders.js";
import { frames, settle } from "./helpers/frames.js";
import {
    firstSecondItems,
    firstSecondThirdItems,
    namedItems,
    renderGridView,
    renderListView,
    renderStatefulListView,
} from "./helpers/list-fixtures.js";
import { MountedText } from "./helpers/mounted-text.js";
import { labelTexts } from "./helpers/row-texts.js";
import { getItemKeys, getSelectionModel } from "./helpers/selection-model.js";

type NamedItem = ListItem<{ name: string }>;
type Message = { id: string; text: string };
type MessageUpdate = (messages: Message[]) => Message[];

const LARGE_FLAT_COUNT = 200_000;

const hundredItems: ListItem<{ name: string }>[] = Array.from({ length: 100 }, (_, index) => ({
    id: `item-${String(index)}`,
    value: { name: `Item ${String(index)}` },
}));

const messages: ListItem<string>[] = Array.from({ length: 200 }, (_, index) => ({
    id: `message-${String(index)}`,
    value: `Message ${String(index)}`,
}));

const cellRenders = { count: 0 };

const words: ListItem<string>[] = Array.from({ length: 400 }, (_, index) => ({
    id: `item ${String(index)}`,
    value: `item ${String(index)}`,
}));

const numberedIds = (name: string, count: number): string[] =>
    Array.from({ length: count }, (_, index) => `${name} ${String(index)}`);

const listViewView = async (items: string[]) => asCollectionView(await renderListView(items), labelTexts);
const gridViewView = async (items: string[]) => asCollectionView(await renderGridView(items), labelTexts);
const renderCount: ListItemRenderer<{ count: number }> = ({ item }) => <GtkLabel>{String(item.count)}</GtkLabel>;

const StatefulItem = ({ name }: { name: string }): ReactNode => {
    const [initial] = useState(name);

    return <GtkLabel>{`${name}:${initial}`}</GtkLabel>;
};

const renderStatefulItem: ListItemRenderer<{ name: string }> = ({ item }) => <StatefulItem name={item.name} />;

const MountedRow = ({ text, onMount }: { text: string; onMount: () => void }): ReactNode => {
    useState(onMount);

    return <GtkLabel label={text} heightRequest={30} />;
};

const SignedRow = ({ author, text }: { author: Promise<string>; text: string }): ReactNode => (
    <GtkLabel>{`${use(author)}: ${text}`}</GtkLabel>
);

const CountedLabel = ({ text }: { text: string }): ReactNode => {
    useEffect(() => {
        cellRenders.count += 1;
    });

    return <GtkLabel label={text} xalign={0} />;
};

const renderMessage: ListItemRenderer<Message> = ({ item }) => <CountedLabel text={item.text} />;
const renderFile: ListItemRenderer<string> = ({ item }) => <CountedLabel text={item} />;

const Chat = ({ messages, scrolled }: { messages: Message[]; scrolled: RefObject<Gtk.ScrolledWindow | null> }) => (
    <GtkScrolledWindow ref={scrolled} minContentHeight={400}>
        <ListView<Message>
            items={messages.map((message) => ({ id: message.id, value: message }))}
            renderItem={renderMessage}
        />
    </GtkScrolledWindow>
);

const renderWord: ListItemRenderer<string> = ({ item }) => <GtkLabel label={item} />;

function FilteredList({ renderItem = renderWord }: { renderItem?: ListItemRenderer<string> }): ReactNode {
    const [query, setQuery] = useState("");

    return (
        <GtkWindow defaultWidth={300} defaultHeight={400}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton label="Only ones" onClicked={() => setQuery("1")} />
                <GtkScrolledWindow vexpand>
                    <ListView items={words.filter(({ id }) => id.includes(query))} renderItem={renderItem} />
                </GtkScrolledWindow>
            </GtkBox>
        </GtkWindow>
    );
}

const countedItems = (offset: number): ListItem<{ count: number }>[] => [
    { id: "1", value: { count: offset } },
    { id: "2", value: { count: offset * 2 } },
];

function LateSelection({ reported }: { reported: string[][] }): ReactNode {
    const [rowId, setRowId] = useState("1");
    const [openId, setOpenId] = useState("1");

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkLabel>{`open:${openId}`}</GtkLabel>
            <ListView
                items={firstSecondItems}
                selectedIds={[rowId === openId ? rowId : openId]}
                onSelectionChanged={(ids) => {
                    reported.push(ids);
                    const [id] = ids;

                    if (id !== undefined && reported.length < 20) {
                        setRowId(id);

                        queueMicrotask(() => {
                            setOpenId(id);
                        });
                    }
                }}
                renderItem={({ item }) => <GtkLabel>{item.name}</GtkLabel>}
            />
        </GtkBox>
    );
}

setFlagsFromString("--expose-gc");

const gc = runInNewContext("gc") as () => void;

describe("ListView", () => {
    it("draws a row per item and follows insertions, removals and value changes", async () => {
        const { ref, rerender } = await renderListView(
            namedItems([
                ["1", "First"],
                ["3", "Third"],
            ]),
        );

        expect(screen.getByRole(Gtk.AccessibleRole.LIST)).toBe(ref.current);
        expect(labelTexts(ref.current)).toEqual(["First", "Third"]);

        await rerender(
            namedItems([
                ["1", "First"],
                ["2", "Second"],
                ["3", "Third"],
            ]),
        );

        expect(labelTexts(ref.current)).toEqual(["First", "Second", "Third"]);

        await rerender(
            namedItems([
                ["1", "First"],
                ["3", "Renamed"],
            ]),
        );

        expect(labelTexts(ref.current)).toEqual(["First", "Renamed"]);
        expect(screen.queryAllByText("Second")).toHaveLength(0);
    });

    it("reorders the rows to match the items array", async () => {
        await expectReordering(listViewView);
    });

    it("keeps a filtered list and a large list in the order they are given", async () => {
        await expectFiltering(listViewView);
        await expectLargeReordering(listViewView);
    });
});

describe("ListView rendering", () => {
    it("gives the renderer the item and redraws when the renderer changes", async () => {
        let renderedItemName: string | undefined;

        const renderItem: ListItemRenderer<{ name: string }> = ({ item }) => {
            renderedItemName = item.name;

            return <GtkLabel>{item.name}</GtkLabel>;
        };

        const items = namedItems([["1", "Test"]]);
        const { ref, rerender } = await renderListView(items, { renderItem });
        expect(renderedItemName).toBe("Test");
        await rerender(items, { renderItem: ({ item }) => <GtkLabel>{`Second: ${item.name}`}</GtkLabel> });
        expect(labelTexts(ref.current)).toEqual(["Second: Test"]);
    });

    it("keeps the row order through repeated value updates", async () => {
        const { ref, rerender } = await renderListView(countedItems(0), { renderItem: renderCount });

        for (let round = 1; round <= 10; round++) {
            await rerender(countedItems(round), { renderItem: renderCount });
            expect(labelTexts(ref.current)).toEqual([String(round), String(round * 2)]);
        }
    });

    it("does not mix up component state between reordered items", async () => {
        const { ref, rerender } = await renderListView(["A", "B"], { renderItem: renderStatefulItem });
        expect(labelTexts(ref.current)).toEqual(["A:A", "B:B"]);
        await rerender(["B", "A"], { renderItem: renderStatefulItem });
        expect(labelTexts(ref.current)).toEqual(["B:B", "A:A"]);
    });

    it("displays updates and appended items in a large flat source", async () => {
        const items: NamedItem[] = Array.from({ length: LARGE_FLAT_COUNT }, (_, index) => ({
            id: String(index),
            value: { name: `Item ${String(index)}` },
        }));

        const options = { isFlat: true, estimatedItemHeight: 40, maxContentHeight: 200 };
        const { ref, rerender } = await renderListView(items, options);
        expect(screen.getByText("Item 0")).toBeVisible();
        const appendedItems = [...items, { id: "appended", value: { name: "Appended" } }];
        await rerender(appendedItems);
        expect(screen.getByText("Item 0")).toBeVisible();
        await rerender(appendedItems.with(0, { id: "replacement", value: { name: "Replacement" } }));
        expect(screen.getByText("Replacement")).toBeVisible();
        expect(screen.queryByText("Item 0")).toBeNull();

        await act(() => {
            ref.current.scrollTo(LARGE_FLAT_COUNT, Gtk.ListScrollFlags.NONE, null);
        });

        await waitFor(() => {
            expect(screen.getByText("Appended")).toBeVisible();
        });
    });
});

describe("ListView rows kept after a replaced stretch", () => {
    it("keeps the rows at its end when 5,000 rows replace the 4,000 before them", async () => {
        const kept = numberedIds("kept", 2000);
        const next = [...numberedIds("new", 5000), ...kept];

        const { ref, rerender } = await renderListView([...numberedIds("old", 4000), ...kept], {
            maxContentHeight: 200,
        });

        await act(() => {
            ref.current.scrollTo(5999, Gtk.ListScrollFlags.NONE, null);
        });

        await waitFor(() => {
            expect(screen.getByText("kept 1999")).toBeVisible();
        });

        await rerender(next);
        expect(getItemKeys(getSelectionModel(ref))).toEqual(next);
        expect(await collectCriticals(() => rerender(["last"]))).toEqual([]);
    });
});

describe("ListView lifetime", () => {
    it("keeps its rows mounted and its scroll position while an Activity hides it", async () => {
        let mounts = 0;

        const countMount = (): void => {
            mounts += 1;
        };

        const ref = createRef<Gtk.ListView>();

        const channel = (mode: "visible" | "hidden") => (
            <Activity mode={mode}>
                <GtkScrolledWindow name="history" heightRequest={300}>
                    <ListView
                        ref={ref}
                        items={messages}
                        renderItem={({ item }) => <MountedRow text={item} onMount={countMount} />}
                    />
                </GtkScrolledWindow>
            </Activity>
        );

        const { rerender } = await render(channel("visible"));
        const adjustment = screen.getByName("history", { as: Gtk.ScrolledWindow }).getVadjustment();

        await act(() => {
            ref.current?.scrollTo(150, Gtk.ListScrollFlags.NONE, null);
        });

        await waitFor(() => {
            expect(screen.getByText("Message 150")).toBeVisible();
        });

        const scrolled = adjustment.getValue();
        const mounted = mounts;
        await rerender(channel("hidden"));
        await rerender(channel("visible"));

        await waitFor(() => {
            expect(screen.getByText("Message 150")).toBeVisible();
        });

        expect(adjustment.getValue()).toBe(scrolled);
        expect(mounts).toBe(mounted);
    });

    it("keeps a focused row in the list until the list leaves the window", async () => {
        const split = (isOpen: boolean) => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton label="Close" />
                {isOpen && (
                    <GtkPaned
                        startChild={
                            <ListView
                                items={firstSecondItems}
                                renderItem={({ item }) => <GtkLabel>{item.name}</GtkLabel>}
                            />
                        }
                        endChild={<GtkLabel>Details</GtkLabel>}
                    />
                )}
            </GtkBox>
        );

        const { rerender } = await render(split(true));
        const row = screen.getByText("Second").getParent();
        const window = row?.getRoot();

        if (row === null || !(window instanceof Gtk.Window)) {
            throw new TypeError("Expected a row in a window");
        }

        row.grabFocus();

        await waitFor(() => {
            expect(window.getFocus()).toBe(row);
        });

        const focusWhenRowLeft: (Gtk.Widget | null)[] = [];

        const handlerId = row.connect("notify::parent", () => {
            focusWhenRowLeft.push(window.getFocus());
        });

        await rerender(split(false));
        row.disconnect(handlerId);
        expect(screen.queryByText("Second")).toBeNull();
        expect(focusWhenRowLeft).not.toContain(row);
        expect(window.getFocus()).not.toBe(row);
    });

    it("shows rows whose content suspends under a boundary above the list once it resolves", async () => {
        const author = Promise.withResolvers<string>();

        await render(
            <Suspense fallback={<GtkLabel>Loading</GtkLabel>}>
                <ListView
                    items={firstSecondItems}
                    renderItem={({ item }) => <SignedRow author={author.promise} text={item.name} />}
                />
            </Suspense>,
        );

        await act(() => {
            author.resolve("Ada");
        });

        expect(await screen.findByText("Ada: First")).toBeVisible();
        expect(screen.getByText("Ada: Second")).toBeVisible();
    });
});

describe("ListView item ids", () => {
    it("reports selection and expansion in the id type of its items", async () => {
        type Folder = "inbox" | "archive";

        const folders: ListItem<{ name: string }, Folder>[] = [
            { id: "inbox", value: { name: "Inbox" } },
            { id: "archive", value: { name: "Archive" } },
        ];

        const reported: Folder[][] = [];

        await render(
            <ListView
                items={folders}
                selectedIds={["inbox"]}
                onSelectionChanged={(ids) => {
                    expectTypeOf(ids).toEqualTypeOf<Folder[]>();
                    reported.push(ids);
                }}
                onExpandedChange={(ids) => {
                    expectTypeOf(ids).toEqualTypeOf<Folder[]>();
                }}
                renderItem={({ item }) => <GtkLabel>{item.name}</GtkLabel>}
            />,
        );

        await userEvent.click(await screen.findByText("Archive"));

        await waitFor(() => {
            expect(reported).toContainEqual(["archive"]);
        });
    });
});

describe("ListView selection", () => {
    it("selects the row named by selectedIds without reporting it back", async () => {
        const reported: string[][] = [];
        const options = { selected: ["2"], onSelectionChanged: (ids: string[]) => reported.push(ids) };
        const { ref, rerender } = await renderListView(firstSecondItems, options);
        const model = getSelectionModel(ref);

        await waitFor(() => {
            expect(model.isSelected(1)).toBe(true);
        });

        await rerender(firstSecondItems, { ...options, selected: ["1"] });

        await waitFor(() => {
            expect(model.isSelected(0)).toBe(true);
        });

        await rerender(firstSecondItems, { ...options, selected: [] });
        expect(model.getSelection().getSize()).toBe(0n);
        expect(labelTexts(ref.current)).toEqual(["First", "Second"]);
        expect(reported).toEqual([]);
    });

    it("settles when selectedIds catches up with a reported selection a commit late", async () => {
        const reported: string[][] = [];
        await render(<LateSelection reported={reported} />);
        await userEvent.click(await screen.findByText("Second"));

        await waitFor(() => {
            expect(screen.queryAllByText("open:2")).toHaveLength(1);
        });

        expect(reported).toEqual([["2"]]);
    });

    it("reports nothing while the list is empty and selects the named row whenever it is listed", async () => {
        const reported: string[][] = [];
        const options = { selected: ["2"], onSelectionChanged: (ids: string[]) => reported.push(ids) };
        const { ref, rerender } = await renderListView([], options);
        await rerender(firstSecondItems, options);

        await waitFor(() => {
            expect(getSelectionModel(ref).isSelected(1)).toBe(true);
        });

        await rerender([], options);
        await rerender(firstSecondItems, options);

        await waitFor(() => {
            expect(getSelectionModel(ref).isSelected(1)).toBe(true);
        });

        expect(reported).toEqual([]);
    });

    it.each([
        ["single", Gtk.SelectionMode.SINGLE],
        ["multiple", Gtk.SelectionMode.MULTIPLE],
    ])("leaves no %s row selected once the selected item leaves the list", async (_mode, selectionMode) => {
        const reported: string[][] = [];
        const options = { selectionMode, selected: ["2"], onSelectionChanged: (ids: string[]) => reported.push(ids) };
        const { ref, rerender } = await renderListView(firstSecondThirdItems, options);
        reported.length = 0;

        await rerender(
            firstSecondThirdItems.filter((item) => item.id !== "2"),
            options,
        );

        expect(getSelectionModel(ref).getSelection().getSize()).toBe(0n);
        expect(reported).toEqual([[]]);
    });
});

describe("ListView selection through the widget", () => {
    it("moves the selection to the row the user clicks, label included", async () => {
        await renderStatefulListView(firstSecondItems);
        const [, second] = await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);

        if (second === undefined) {
            throw new TypeError("Expected a second row");
        }

        await userEvent.click(second);

        await waitFor(() => {
            expect(screen.queryAllByText("selected:2")).toHaveLength(1);
        });

        await userEvent.click(screen.getByText("First"));

        await waitFor(() => {
            expect(screen.queryAllByText("selected:1")).toHaveLength(1);
        });
    });

    it("re-asserts selectedIds after the widget selects another row on its own", async () => {
        const { ref, rerender } = await renderListView(firstSecondItems, { selected: ["2"] });
        const model = getSelectionModel(ref);

        await waitFor(() => {
            expect(model.isSelected(1)).toBe(true);
        });

        await act(() => {
            model.selectItem(0, true);
        });

        await rerender(firstSecondItems, { selected: ["2"] });

        await waitFor(() => {
            expect(model.isSelected(0)).toBe(false);
            expect(model.isSelected(1)).toBe(true);
        });
    });
});

describe("ListView selection while scrolled", () => {
    it("keeps the scroll position when a row is selected after scrolling", async () => {
        const { ref } = await renderStatefulListView(hundredItems, { maxContentHeight: 200 });
        const scroller = ref.current.getAncestor(Gtk.ScrolledWindow.prototype.__type__);

        if (!(scroller instanceof Gtk.ScrolledWindow)) {
            throw new TypeError("Expected the list to sit inside a scrolled window");
        }

        const adjustment = scroller.getVadjustment();
        ref.current.scrollTo(99, Gtk.ListScrollFlags.FOCUS, null);

        await waitFor(() => {
            adjustment.setValue(adjustment.getUpper() - adjustment.getPageSize());
            expect(adjustment.getValue()).toBeGreaterThan(0);
        });

        const before = adjustment.getValue();
        await userEvent.selectOptions(ref.current, 99);
        expect(adjustment.getValue()).toBe(before);
    });
});

describe("ListView selection modes", () => {
    it("reports every row the user selects when the mode allows several", async () => {
        const { ref } = await renderStatefulListView(firstSecondItems, {
            selectionMode: Gtk.SelectionMode.MULTIPLE,
        });

        await userEvent.selectOptions(ref.current, [0, 1]);

        await waitFor(() => {
            expect(screen.queryAllByText("selected:1,2")).toHaveLength(1);
        });
    });

    it("keeps the selection when selectionMode and selectedIds change together", async () => {
        const { ref, rerender } = await renderListView(firstSecondThirdItems, {
            selectionMode: Gtk.SelectionMode.SINGLE,
            selected: ["1"],
        });

        await rerender(firstSecondThirdItems, {
            selectionMode: Gtk.SelectionMode.MULTIPLE,
            selected: ["1", "3"],
        });

        await waitFor(() => {
            const selection = getSelectionModel(ref).getSelection();
            expect(selection.getSize()).toBe(2n);
            expect(selection.contains(0)).toBe(true);
            expect(selection.contains(2)).toBe(true);
        });
    });

    it("selects a row that only comes into view after scrolling", async () => {
        const { ref } = await renderStatefulListView(hundredItems);
        ref.current.scrollTo(99, Gtk.ListScrollFlags.NONE, null);
        await userEvent.selectOptions(ref.current, 99);

        await waitFor(() => {
            expect(screen.queryAllByText("selected:item-99")).toHaveLength(1);
        });
    });
});

describe("ListView selection across many rows", () => {
    it("selects every row when selectedIds lists every row", async () => {
        let selectedIds: string[] = [];

        const onSelectionChanged = (ids: string[]): void => {
            selectedIds = ids;
        };

        const everyId = hundredItems.map((item) => item.id);

        const { ref } = await renderListView(hundredItems, {
            selectionMode: Gtk.SelectionMode.MULTIPLE,
            selected: everyId,
            onSelectionChanged,
        });

        await waitFor(() => {
            const selection = getSelectionModel(ref).getSelection();
            expect(selection.getSize()).toBe(BigInt(hundredItems.length));
            expect(selection.getMinimum()).toBe(0);
            expect(selection.getMaximum()).toBe(hundredItems.length - 1);
        });

        expect(selectedIds).toEqual([]);
    });

    it("narrows a whole-list selection to scattered rows and then to none", async () => {
        let selectedIds: string[] | null = null;

        const onSelectionChanged = (ids: string[]): void => {
            selectedIds = ids;
        };

        const options = { selectionMode: Gtk.SelectionMode.MULTIPLE, onSelectionChanged };
        const everyId = hundredItems.map((item) => item.id);
        const scattered = ["item-0", "item-50", "item-99"];
        const { ref, rerender } = await renderListView(hundredItems, { ...options, selected: everyId });
        await rerender(hundredItems, { ...options, selected: scattered });

        await waitFor(() => {
            const selection = getSelectionModel(ref).getSelection();
            expect(selection.getSize()).toBe(3n);
            expect(selection.contains(0)).toBe(true);
            expect(selection.contains(50)).toBe(true);
            expect(selection.contains(99)).toBe(true);
        });

        await rerender(hundredItems, { ...options, selected: [] });

        await waitFor(() => {
            expect(getSelectionModel(ref).getSelection().getSize()).toBe(0n);
        });

        expect(selectedIds).toBeNull();
    });

    it("selects a clicked row without reading every item of the list", async () => {
        const reads = { count: 0 };

        const items: NamedItem[] = Array.from({ length: 10_000 }, (_, index) => ({
            get id() {
                reads.count += 1;

                return `item-${String(index)}`;
            },
            value: { name: `Item ${String(index)}` },
        }));

        let selectedIds: string[] = [];

        await renderStatefulListView(items, {
            onSelectionChanged: (ids) => {
                selectedIds = ids;
            },
        });

        const row = await screen.findByText("Item 5");
        reads.count = 0;
        await userEvent.click(row);

        await waitFor(() => {
            expect(selectedIds).toEqual(["item-5"]);
        });

        expect(reads.count).toBeLessThan(items.length / 10);
    });
});

describe("ListView cell renders", () => {
    it("renders only the row whose value changes when the items are mapped again", async () => {
        const scrolled = createRef<Gtk.ScrolledWindow>();

        let messages = Array.from({ length: 5000 }, (_, index) => ({
            id: `m${String(index)}`,
            text: `message ${String(index)}`,
        }));

        const { rerender } = await render(<Chat messages={messages} scrolled={scrolled} />);
        const window = scrolled.current;

        if (window === null) {
            throw new TypeError("Expected the list to render");
        }

        await settle(window, () => cellRenders.count);

        const updates: [string, MessageUpdate][] = [
            ["append", (current) => [...current, { id: "new", text: "new" }]],
            ["edit row 3", (current) => current.map((m, i) => (i === 3 ? { ...m, text: "edited" } : m))],
            ["remove row 4000", (current) => current.filter((_, i) => i !== 4000)],
        ];

        const renders: Record<string, number> = {};

        for (const [name, update] of updates) {
            cellRenders.count = 0;
            messages = update(messages);
            await rerender(<Chat messages={messages} scrolled={scrolled} />);
            await frames(window, 5);
            renders[name] = cellRenders.count;
        }

        expect(renders).toEqual({ append: 0, "edit row 3": 1, "remove row 4000": 0 });
    });

    it("renders only the new cell when an item is inserted before the others", async () => {
        const scrolled = createRef<Gtk.ScrolledWindow>();

        const files: ListItem<string>[] = Array.from({ length: 300 }, (_, index) => ({
            id: String(index),
            value: `file ${String(index)}`,
        }));

        const draw = (items: ListItem<string>[]): ReactNode => (
            <GtkScrolledWindow ref={scrolled} minContentWidth={1400} minContentHeight={700}>
                <GridView items={items} minColumns={30} maxColumns={30} renderItem={renderFile} />
            </GtkScrolledWindow>
        );

        const { rerender } = await render(draw(files));
        const window = scrolled.current;

        if (window === null) {
            throw new TypeError("Expected the grid to render");
        }

        await settle(window, () => cellRenders.count);
        cellRenders.count = 0;
        await rerender(draw([{ id: "new", value: "new file" }, ...files]));
        await frames(window, 5);
        expect(cellRenders.count).toBe(1);
    });

    it.each([false, true])(
        "creates a label for each row it renders while scrolling unless it recycles cells (shouldRecycle: %s)",
        async (shouldRecycle) => {
            const scrolled = createRef<Gtk.ScrolledWindow>();
            const counts = { renders: 0, labels: 0 };

            const countLabel = (label: Gtk.Label | null): void => {
                if (label !== null) {
                    counts.labels += 1;
                }
            };

            const Row = ({ index }: { index: number }): ReactNode => {
                useEffect(() => {
                    counts.renders += 1;
                });

                return <GtkLabel ref={countLabel} label={`Row ${String(index)}`} />;
            };

            const items = Array.from({ length: 100_000 }, (_, index) => ({ id: String(index), value: index }));

            await render(
                <GtkScrolledWindow ref={scrolled} heightRequest={600} widthRequest={300}>
                    <ListView
                        items={items}
                        isFlat
                        shouldRecycle={shouldRecycle}
                        renderItem={({ item }) => <Row index={item} />}
                    />
                </GtkScrolledWindow>,
            );

            const window = scrolled.current;

            if (window === null) {
                throw new TypeError("Expected the list to render");
            }

            const adjustment = window.getVadjustment();

            const scrollPage = async (): Promise<void> => {
                await act(() => {
                    adjustment.setValue(adjustment.getValue() + adjustment.getPageSize());
                });

                await frames(window, 2);
            };

            await settle(window, () => counts.renders);

            for (let page = 0; page < 5; page++) {
                await scrollPage();
            }

            const before = { ...counts };

            for (let page = 0; page < 20; page++) {
                await scrollPage();
            }

            const renders = counts.renders - before.renders;
            expect(renders).toBeGreaterThan(0);
            expect(counts.labels - before.labels).toBe(shouldRecycle ? 0 : renders);
        },
    );

    it.each([1, 2, 3, 4, 5, 6])("renders the rows a click filters inside act, run %i", async () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        await render(<FilteredList />);
        await screen.findByText("item 0");
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Only ones" }));
        await new Promise((resolve) => setTimeout(resolve, 500));
        const warnings = errors.mock.calls.filter(([message]) => String(message).includes("not wrapped in act"));
        errors.mockRestore();
        expect(warnings).toEqual([]);
    });

    it("leaves the cells alone when removed rows are collected", async () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        await render(<FilteredList />);
        await screen.findByText("item 0");
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Only ones" }));

        for (let round = 0; round < 5; round += 1) {
            gc();
            await new Promise((resolve) => setTimeout(resolve, 20));
        }

        const warnings = errors.mock.calls.filter(([message]) => String(message).includes("not wrapped in act"));
        errors.mockRestore();
        expect(warnings).toEqual([]);
    });

    it("unmounts the cells of the rows a click filters out while the test still holds those rows", async () => {
        const mounted = new Set<string>();
        await render(<FilteredList renderItem={({ item }) => <MountedText text={item} mounted={mounted} />} />);
        const rows = await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Only ones" }));
        expect(rows.filter((row) => row.getParent() === null)).not.toEqual([]);
        expect([...mounted].filter((word) => !word.includes("1"))).toEqual([]);
    });
});

describe("ListView row properties", () => {
    it("names rows and keeps a non-selectable row out of the selection", async () => {
        const selections: string[][] = [];

        const rowProps = ({ item }: { item: { name: string } }) => ({
            accessibleLabel: `Task ${item.name}`,
            isSelectable: item.name !== "Second",
        });

        const list = (items: ListItem<{ name: string }>[]) => (
            <ListView
                items={items}
                onSelectionChanged={(ids) => selections.push(ids)}
                rowProps={rowProps}
                renderItem={({ item }) => <GtkLabel>{item.name}</GtkLabel>}
            />
        );

        const { rerender } = await render(list(firstSecondItems));
        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Task First" })).toBeVisible();
        await userEvent.click(screen.getByText("Second"));
        expect(selections).not.toContainEqual(["2"]);
        await rerender(list(firstSecondItems.with(0, { id: "1", value: { name: "Renamed" } })));
        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Task Renamed" })).toBeVisible();
        expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Task First" })).toBeNull();
    });
});

describe("GridView", () => {
    it("names its cells through rowProps", async () => {
        await render(
            <GridView
                items={firstSecondItems}
                rowProps={({ item }) => ({ accessibleLabel: `Cell ${item.name}` })}
                renderItem={({ item }) => <GtkLabel>{item.name}</GtkLabel>}
            />,
        );

        expect(screen.getByRole(Gtk.AccessibleRole.GRID_CELL, { name: "Cell Second" })).toBeVisible();
    });

    it("draws a cell per item and reorders them to match the items array", async () => {
        await expectReordering(gridViewView);
    });

    it("renders the grid with single-click activation", async () => {
        const { ref } = await renderGridView(["First"], { singleClickActivate: true });
        expect(screen.getByRole(Gtk.AccessibleRole.GRID)).toBe(ref.current);
        expect(ref.current).toHaveObjectProperty("singleClickActivate", true);
        expect(screen.getByText("First")).toBeVisible();
    });

    it("ignores nested children and draws no expander", async () => {
        const { ref } = await renderGridView([
            { id: "a", value: { name: "A" }, children: [{ id: "a0", value: { name: "A0" } }] },
            { id: "b", value: { name: "B" } },
        ]);

        expect(labelTexts(ref.current)).toEqual(["A", "B"]);
        expect(expanderCount()).toBe(0);
    });
});
