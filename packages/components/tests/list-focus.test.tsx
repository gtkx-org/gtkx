import {
    ColumnView,
    DropDown,
    GridView,
    type ListItem,
    type ListSection,
    ListView,
    useFlattenListModel,
    useHeaderFactory,
    useItemFactory,
    useListModel,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkEntry, GtkLabel, GtkListView, GtkNoSelection, GtkScrolledWindow, GtkWindow } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useImperativeHandle, useState } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type Note = ListItem<string>;
type ViewProps = { ids: string[] };
type View = (props: ViewProps) => ReactNode;
type SetIds = (ids: string[]) => void;

const NOTES = Array.from({ length: 30 }, (_, index) => `note ${String(index)}`);

const toNotes = (ids: string[]): Note[] => ids.map((id) => ({ id, value: id }));

const toTree = (ids: string[]): Note[] =>
    ids.map((id, index) =>
        index === 0 ? { id, value: id, children: [{ id: `${id} child`, value: id }] } : { id, value: id },
    );

const toSections = (ids: string[]): ListSection<string, string>[] =>
    [0, 10, 20].map((start) => ({
        id: `section ${String(start)}`,
        value: `section ${String(start)}`,
        data: toNotes(ids.slice(start, start + 10)),
    }));

const toBranches = (ids: string[]): Note[] =>
    toSections(ids).map(({ id, value, data }) => ({ id, value, children: data }));

const renderNote = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} heightRequest={40} />;

const renderNoteWithEntry = ({ item }: { item: string }): ReactNode => (
    <GtkBox heightRequest={40}>
        <GtkLabel label={item} />
        <GtkEntry />
    </GtkBox>
);

const renderSection = ({ section }: { section: string }): ReactNode => <GtkLabel label={section} />;

const ListOfNotes: View = ({ ids }) => <ListView items={toNotes(ids)} renderItem={renderNote} />;

const SectionedList: View = ({ ids }) => (
    <ListView sections={toSections(ids)} renderItem={renderNote} renderHeader={renderSection} />
);

const NativeList: View = ({ ids }) => {
    const model = useListModel(toNotes(ids), { key: (note) => note.id });
    const [factory, cells] = useItemFactory<Note>(({ item }) => renderNote({ item: item.value }));

    return (
        <>
            <GtkListView model={<GtkNoSelection model={model} />} factory={factory} />
            {cells}
        </>
    );
};

const NativeSectionedList: View = ({ ids }) => {
    const model = useFlattenListModel(toSections(ids), {
        key: (section) => section.id,
        getItems: (section) => section.data,
        itemKey: (note) => note.id,
    });
    const [factory, cells] = useItemFactory<Note>(({ item }) => renderNote({ item: item.value }));
    const [headerFactory, headers] = useHeaderFactory<Note>(() => <GtkLabel label="section" />);

    return (
        <>
            <GtkListView model={<GtkNoSelection model={model} />} factory={factory} headerFactory={headerFactory} />
            {cells}
            {headers}
        </>
    );
};

const views: [string, View][] = [
    ["ListView", ListOfNotes],
    ["GridView", ({ ids }) => <GridView items={toNotes(ids)} renderItem={renderNote} minColumns={3} maxColumns={3} />],
    [
        "ColumnView",
        ({ ids }) => (
            <ColumnView items={toNotes(ids)} columns={[{ id: "note", title: "Note", renderCell: renderNote }]} />
        ),
    ],
    ["tree ListView", ({ ids }) => <ListView items={toTree(ids)} renderItem={renderNote} />],
    ["sectioned ListView", SectionedList],
    ["GtkListView through useListModel", NativeList],
    ["sectioned GtkListView through useFlattenListModel", NativeSectionedList],
];

const Notes = ({
    View,
    ids: initial,
    scrolled,
    setIds,
}: {
    View: View;
    ids: string[];
    scrolled: RefObject<Gtk.ScrolledWindow | null>;
    setIds: RefObject<SetIds | null>;
}): ReactNode => {
    const [ids, set] = useState(initial);
    useImperativeHandle(setIds, () => set, []);

    return (
        <GtkScrolledWindow ref={scrolled} minContentHeight={200} maxContentHeight={200} minContentWidth={300}>
            <View ids={ids} />
        </GtkScrolledWindow>
    );
};

const mounted = <T,>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("Expected the widget to be mounted");
    }

    return ref.current;
};

const getView = (window: Gtk.ScrolledWindow): Gtk.Widget => {
    const view = window.getChild();

    if (view === null) {
        throw new Error("Expected the scrolled window to hold the view");
    }

    return view;
};

const setNotes = async (window: Gtk.Widget, setIds: RefObject<SetIds | null>, ids: string[]): Promise<void> => {
    await act(() => {
        mounted(setIds)(ids);
    });
    await frames(window, 10);
};

const renderNotes = async (View: View) => {
    const scrolled = createRef<Gtk.ScrolledWindow>();
    const setIds = createRef<SetIds>();
    await render(<Notes View={View} ids={NOTES} scrolled={scrolled} setIds={setIds} />);
    const window = mounted(scrolled);
    await frames(window, 3);

    return {
        window,
        view: getView(window),
        adjustment: window.getVadjustment(),
        change: (ids: string[]) => setNotes(window, setIds, ids),
    };
};

/** Scrolls the view to the row at the position with `scrollTo`, moving the focus to it. */
const focusRow = async (window: Gtk.Widget, view: Gtk.Widget, position: number): Promise<void> => {
    await act(() => {
        if (view instanceof Gtk.ColumnView) {
            view.scrollTo(position, null, Gtk.ListScrollFlags.FOCUS, null);
        } else if (view instanceof Gtk.ListView || view instanceof Gtk.GridView) {
            view.scrollTo(position, Gtk.ListScrollFlags.FOCUS, null);
        }
    });
    await frames(window, 3);
};

const findFirst = <W extends Gtk.Widget>(widget: Gtk.Widget, type: new (...args: never[]) => W): W | null => {
    if (widget instanceof type) {
        return widget;
    }

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const found = findFirst(child, type);

        if (found !== null) {
            return found;
        }
    }

    return null;
};

/** The row of a list view that holds the window's focus: the child of the list widget that the focus is in. */
const findFocusedRow = (widget: Gtk.Widget): Gtk.Widget | null => {
    let row = widget.getRoot()?.getFocus() ?? null;

    while (row !== null && !(row.getParent() instanceof Gtk.ListBase)) {
        row = row.getParent();
    }

    return row;
};

const getFocusedText = (widget: Gtk.Widget): string | null => {
    const row = findFocusedRow(widget);

    return row === null ? null : (findFirst(row, Gtk.Label)?.getLabel() ?? null);
};

/** The distance from the top of the scrolled window to the top of the focused row. */
const getFocusedTop = (window: Gtk.ScrolledWindow): number | null => {
    const row = findFocusedRow(window);

    return row === null ? null : row.computeBounds(window)[1].origin.y;
};

describe("a list whose focused row a change removes", () => {
    it.each(views)("keeps the focus at the replaced last row of a %s, and its scroll position", async (_name, View) => {
        const { window, view, adjustment, change } = await renderNotes(View);
        await focusRow(window, view, 29);
        const value = adjustment.getValue();
        expect(value).toBeGreaterThan(0);

        await change(NOTES.with(29, "saved"));

        expect(getFocusedText(window)).toBe("saved");
        expect(adjustment.getValue()).toBe(value);
    });

    it.each([
        ["middle", 15],
        ["first", 0],
    ])("keeps the focus at the replaced %s row of a ListView, and its scroll position", async (_name, position) => {
        const { window, view, adjustment, change } = await renderNotes(ListOfNotes);
        await focusRow(window, view, position);
        const value = adjustment.getValue();

        await change(NOTES.with(position, "saved"));

        expect(getFocusedText(window)).toBe("saved");
        expect(adjustment.getValue()).toBe(value);
    });

    it("keeps the focus at its position when the focused row is replaced with its neighbours", async () => {
        const { window, view, adjustment, change } = await renderNotes(ListOfNotes);
        await focusRow(window, view, 29);
        const value = adjustment.getValue();

        await change([...NOTES.slice(0, 27), "saved 27", "saved 28", "saved 29"]);

        expect(getFocusedText(window)).toBe("saved 29");
        expect(adjustment.getValue()).toBe(value);
    });

    it("moves the focus to the next row when the focused row is removed, and keeps the scroll position", async () => {
        const { window, view, adjustment, change } = await renderNotes(ListOfNotes);
        await focusRow(window, view, 15);
        const value = adjustment.getValue();

        await change(NOTES.toSpliced(15, 1));

        expect(getFocusedText(window)).toBe("note 16");
        expect(adjustment.getValue()).toBe(value);
    });

    it("moves the focus to the new last row when the focused last row is removed, and stays at the end", async () => {
        const { window, view, adjustment, change } = await renderNotes(ListOfNotes);
        await focusRow(window, view, 29);

        await change(NOTES.toSpliced(29, 1));

        expect(getFocusedText(window)).toBe("note 28");
        expect(adjustment.getValue()).toBe(adjustment.getUpper() - adjustment.getPageSize());
    });

    it.each([
        ["ListView", SectionedList],
        ["GtkListView through useFlattenListModel", NativeSectionedList],
    ])(
        "keeps the focus at its position when a sectioned %s replaces the focused row's section",
        async (_name, View) => {
            const { window, view, adjustment, change } = await renderNotes(View);
            await focusRow(window, view, 29);
            const value = adjustment.getValue();

            await change([...NOTES.slice(0, 20), ...NOTES.slice(20).map((id) => `saved ${id}`)]);

            expect(getFocusedText(window)).toBe("saved note 29");
            expect(adjustment.getValue()).toBe(value);
        },
    );

    it("keeps the focus on a tree row that gains children", async () => {
        const Tree: View = ({ ids }) => (
            <ListView
                items={ids.map((id, index) =>
                    index === 0 || id.endsWith("parent")
                        ? { id, value: id, children: [{ id: `${id} child`, value: `${id} child` }] }
                        : { id, value: id },
                )}
                renderItem={renderNote}
            />
        );
        const { window, view, adjustment, change } = await renderNotes(Tree);
        await focusRow(window, view, 29);
        const value = adjustment.getValue();

        await change(NOTES.with(29, "note 29 parent"));

        expect(getFocusedText(window)).toBe("note 29 parent");
        expect(adjustment.getValue()).toBe(value);
    });

    it.each([
        ["followed by other rows", "note 10", 10],
        ["at the end", "folder", 20],
    ])(
        "moves the focus from a child of a folder %s that expandedIds collapses to %s, at the same place in the view",
        async (_name, focused, at) => {
            const folder: Note = {
                id: "folder",
                value: "folder",
                children: toNotes(NOTES.slice(0, 10).map((id) => `folder ${id}`)),
            };
            const Folders: View = ({ ids }) => (
                <ListView
                    items={toNotes(NOTES.slice(0, 20)).toSpliced(at, 0, folder)}
                    expandedIds={ids}
                    renderItem={renderNote}
                />
            );
            const scrolled = createRef<Gtk.ScrolledWindow>();
            const setIds = createRef<SetIds>();
            await render(<Notes View={Folders} ids={["folder"]} scrolled={scrolled} setIds={setIds} />);
            const window = mounted(scrolled);
            await frames(window, 3);
            await focusRow(window, getView(window), at + 10);
            const top = getFocusedTop(window);
            expect(window.getVadjustment().getValue()).toBeGreaterThan(0);

            await setNotes(window, setIds, []);

            expect(getFocusedText(window)).toBe(focused);
            expect(getFocusedTop(window)).toBe(top);
        },
    );

    it.each([
        ["ListView", ({ ids }: ViewProps) => <ListView items={toNotes(ids)} renderItem={renderNoteWithEntry} />],
        [
            "ColumnView",
            ({ ids }: ViewProps) => (
                <ColumnView
                    items={toNotes(ids)}
                    columns={[{ id: "note", title: "Note", renderCell: renderNoteWithEntry }]}
                />
            ),
        ],
    ])("moves the focus from an entry in a replaced row of a %s to the row that replaced it", async (_name, View) => {
        const { window, view, adjustment, change } = await renderNotes(View);
        await focusRow(window, view, 29);
        const row = findFocusedRow(window);
        const entry = row === null ? null : findFirst(row, Gtk.Entry);

        if (entry === null) {
            throw new Error("Expected the focused row to hold an entry");
        }

        await act(() => {
            entry.grabFocus();
        });
        await frames(window, 3);
        const value = adjustment.getValue();

        await change(NOTES.with(29, "saved"));

        expect(getFocusedText(window)).toBe("saved");
        expect(adjustment.getValue()).toBe(value);
    });

    it("keeps the focus at the replaced row of a DropDown's popup, and the popup's scroll position", async () => {
        const setIds = createRef<SetIds>();
        const Picker = () => {
            const [ids, set] = useState(NOTES);
            useImperativeHandle(setIds, () => set, []);

            return <DropDown items={toNotes(ids)} />;
        };
        await render(<Picker />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
        const list = (await screen.findByText("note 1")).getAncestor(Gtk.ListView.prototype.__type__);

        if (!(list instanceof Gtk.ListView)) {
            throw new TypeError("Expected the popup to list the notes");
        }

        await focusRow(list, list, 29);
        const adjustment = list.getVadjustment();
        const value = adjustment?.getValue();
        expect(value).toBeGreaterThan(0);

        await setNotes(list, setIds, NOTES.with(29, "saved"));

        expect(getFocusedText(list)).toBe("saved");
        expect(adjustment?.getValue()).toBe(value);
    });

    it("keeps a ListView with shouldStickToEnd at its end, following later items", async () => {
        const Chat: View = ({ ids }) => <ListView items={toNotes(ids)} renderItem={renderNote} shouldStickToEnd />;
        const { window, view, adjustment, change } = await renderNotes(Chat);
        await focusRow(window, view, 29);

        await change(NOTES.with(29, "saved"));
        expect(getFocusedText(window)).toBe("saved");
        expect(adjustment.getValue()).toBe(adjustment.getUpper() - adjustment.getPageSize());

        await change([...NOTES.with(29, "saved"), "note 30"]);
        expect(adjustment.getUpper()).toBeGreaterThanOrEqual(31 * 40);
        expect(adjustment.getValue()).toBe(adjustment.getUpper() - adjustment.getPageSize());
    });
});

describe("a list whose focused row a change keeps", () => {
    it.each<[string, View]>([
        ["a sectioned ListView", SectionedList],
        ["a sectioned GtkListView through useFlattenListModel", NativeSectionedList],
        [
            "a ListView with collapsed branches",
            ({ ids }) => (
                <ListView
                    items={toNotes(ids).map((note) => ({ ...note, children: toNotes([`${note.id} child`]) }))}
                    renderItem={renderNote}
                />
            ),
        ],
        [
            "a ListView with expanded branches",
            ({ ids }) => (
                <ListView
                    items={toBranches(ids)}
                    expandedIds={["section 0", "section 10", "section 20"]}
                    renderItem={renderNote}
                />
            ),
        ],
    ])("keeps the focus and its place in the view on a row that a filter leaves in %s", async (_name, View) => {
        const { window, view, change } = await renderNotes(View);
        await focusRow(window, view, 15);
        const focused = getFocusedText(window);
        const top = getFocusedTop(window);

        await change(NOTES.filter((id) => id === focused || Number(id.split(" ")[1]) < 12));

        expect(focused).not.toBeNull();
        expect(getFocusedText(window)).toBe(focused);
        expect(getFocusedTop(window)).toBe(top);
    });

    it("leaves the focus on another row it keeps", async () => {
        const { window, view, adjustment, change } = await renderNotes(ListOfNotes);
        await focusRow(window, view, 15);
        const value = adjustment.getValue();

        await change(NOTES.with(29, "saved").with(14, "saved 14"));

        expect(getFocusedText(window)).toBe("note 15");
        expect(adjustment.getValue()).toBe(value);
    });

    it("leaves the focus on a widget outside the list", async () => {
        const entry = createRef<Gtk.Entry>();
        const scrolled = createRef<Gtk.ScrolledWindow>();
        const setIds = createRef<SetIds>();
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkEntry ref={entry} />
                <Notes View={ListOfNotes} ids={NOTES} scrolled={scrolled} setIds={setIds} />
            </GtkBox>,
        );
        const window = mounted(scrolled);
        await focusRow(window, getView(window), 29);
        await act(() => {
            mounted(entry).grabFocus();
        });
        await frames(window, 3);
        const value = window.getVadjustment().getValue();

        await setNotes(window, setIds, NOTES.with(29, "saved"));

        expect(mounted(entry)).toHaveFocus();
        expect(window.getVadjustment().getValue()).toBe(value);
    });

    it("leaves the focus of another window alone", async () => {
        const scrolled = createRef<Gtk.ScrolledWindow>();
        const setIds = createRef<SetIds>();
        const other = createRef<Gtk.Window>();
        const otherEntry = createRef<Gtk.Entry>();
        const tree = (isOtherOpen: boolean): ReactNode => (
            <>
                <GtkWindow title="Notes" defaultWidth={300} defaultHeight={240}>
                    <Notes View={ListOfNotes} ids={NOTES} scrolled={scrolled} setIds={setIds} />
                </GtkWindow>
                {isOtherOpen && (
                    <GtkWindow ref={other} title="Other">
                        <GtkEntry ref={otherEntry} />
                    </GtkWindow>
                )}
            </>
        );
        const { rerender } = await render(tree(false), { container: rootElement });
        const window = mounted(scrolled);
        await frames(window, 3);
        await focusRow(window, getView(window), 29);
        await rerender(tree(true));
        await waitFor(() => {
            expect(mounted(other).isActive()).toBe(true);
        });
        await act(() => {
            mounted(otherEntry).grabFocus();
        });

        await setNotes(window, setIds, NOTES.with(29, "saved"));

        expect(mounted(otherEntry)).toHaveFocus();
        expect(getFocusedText(window)).toBe("saved");
    });
});
