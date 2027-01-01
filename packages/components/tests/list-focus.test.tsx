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
    useTreeListModel,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkCheckButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkEntry,
    GtkGridView,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkTreeExpander,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { flushSync, rootElement, useSignal } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useImperativeHandle, useState } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type Note = ListItem<string>;
type ViewProps = { ids: string[] };
type View = (props: ViewProps) => ReactNode;
type SetIds = (ids: string[]) => void;
type NativeNotesProps = { notes: Note[]; autoexpand?: boolean; revision?: string };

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

const toFolders = (ids: string[]): Note[] =>
    ids.map((id) => ({ id, value: id, children: [{ id: `${id} child`, value: `${id} child` }] }));

const renderCheck = ({ item }: { item: string }): ReactNode => <GtkCheckButton label={item} />;
const FolderList: View = ({ ids }) => <ListView items={toFolders(ids)} renderItem={renderNote} />;
const getFolderChildren = (note: Note): Note[] | null => note.children?.slice() ?? null;

const NativeNotes = ({ notes, autoexpand, revision }: NativeNotesProps): ReactNode => {
    const model = useTreeListModel(notes, { key: (note) => note.id, getChildren: getFolderChildren, autoexpand });

    const [factory, cells] = useItemFactory<Note>(({ item, row }) => (
        <GtkTreeExpander key={revision} listRow={row}>
            <GtkLabel label={item.value} heightRequest={40} />
        </GtkTreeExpander>
    ));

    return (
        <>
            <GtkListView model={<GtkNoSelection model={model} />} factory={factory} />
            {cells}
        </>
    );
};

const NativeTree: View = ({ ids }) => <NativeNotes notes={toFolders(ids)} />;

const treeViews: [string, View][] = [
    ["GtkListView through useTreeListModel", NativeTree],
    ["ListView", FolderList],
    [
        "ColumnView",
        ({ ids }) => (
            <ColumnView items={toFolders(ids)} columns={[{ id: "note", title: "Note", renderCell: renderNote }]} />
        ),
    ],
    [
        "ListView with one open branch",
        ({ ids }) => (
            <ListView
                items={[{ id: "all", value: "all", children: toNotes(ids) }]}
                expandedIds={["all"]}
                renderItem={renderNote}
            />
        ),
    ],
];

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

const setIdsNow = async (setIds: RefObject<SetIds | null>, ids: string[]): Promise<void> => {
    await act(() => {
        mounted(setIds)(ids);
    });
};

const setNotes = async (window: Gtk.Widget, setIds: RefObject<SetIds | null>, ids: string[]): Promise<void> => {
    await setIdsNow(setIds, ids);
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
        changeNow: (ids: string[]) => setIdsNow(setIds, ids),
        changeAtOnce: (ids: string[]) => {
            flushSync(() => {
                mounted(setIds)(ids);
            });
        },
    };
};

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

const getFocusedTop = (window: Gtk.ScrolledWindow): number | null => {
    const row = findFocusedRow(window);

    return row === null ? null : row.computeBounds(window)[1].origin.y;
};

const moveNote = (from: number, to: number): string[] =>
    NOTES.toSpliced(from, 1).toSpliced(to, 0, `note ${String(from)}`);

const focusNote = async (window: Gtk.Widget, name: string): Promise<void> => {
    await userEvent.click(screen.getByText(name));
    await frames(window, 3);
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

    it.each(views.slice(0, 3))(
        "moves the focus to the next row of a long %s, and not far away",
        async (_name, View) => {
            const ids = Array.from({ length: 1000 }, (_, index) => `note ${String(index)}`);
            const { window, view, adjustment, change } = await renderNotes(View);
            await change(ids);
            await focusRow(window, view, 15);
            const value = adjustment.getValue();
            await change(ids.toSpliced(15, 1));
            expect(getFocusedText(window)).toBe("note 16");
            expect(adjustment.getValue()).toBe(value);
        },
    );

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

describe("a tree whose focused row a change moves", () => {
    describe.each(treeViews)("in a %s", (_name, View) => {
        it.each([
            ["up", 3, 0],
            ["down", 1, 3],
            ["to the other end of the rows above the view", 0, 5],
        ])("keeps the focus on a row that moves %s, and the scroll position the user chose", async (_way, from, to) => {
            const { window, adjustment, change } = await renderNotes(View);
            await focusNote(window, `note ${String(from)}`);

            await act(() => {
                adjustment.setValue(605);
            });

            await frames(window, 3);
            await change(moveNote(from, to));
            expect(getFocusedText(window)).toBe(`note ${String(from)}`);
            expect(adjustment.getValue()).toBe(605);
            await userEvent.keyboard("{ArrowDown}");
            expect(getFocusedText(window)).toBe(moveNote(from, to)[to + 1]);
        });

        it("keeps the focus and the scroll position when every row moves", async () => {
            const { window, adjustment, change } = await renderNotes(View);
            await focusNote(window, "note 2");

            await act(() => {
                adjustment.setValue(405);
            });

            await frames(window, 3);
            await change(NOTES.toReversed());
            expect(getFocusedText(window)).toBe("note 2");
            expect(adjustment.getValue()).toBe(405);
            await userEvent.keyboard("{ArrowDown}");
            expect(getFocusedText(window)).toBe("note 1");
        });
    });

    describe.each(treeViews.slice(0, 2))("in a long %s", (_name, View) => {
        it.each([
            ["up", 2, 0, 0],
            ["up while scrolled away", 2, 0, 30_000],
            ["down while scrolled away", 1, 3, 30_000],
            ["far down", 1, 600, 0],
            ["far down while scrolled away", 1, 600, 10_000],
        ])("follows a row that moves %s", async (_move, from, to, value) => {
            const ids = Array.from({ length: 1000 }, (_, index) => `note ${String(index)}`);
            const moved = ids.toSpliced(from, 1).toSpliced(to, 0, `note ${String(from)}`);
            const { window, adjustment, change } = await renderNotes(View);
            await change(ids);
            await focusNote(window, `note ${String(from)}`);

            await act(() => {
                adjustment.setValue(value);
            });

            await frames(window, 3);
            await change(moved);
            expect(getFocusedText(window)).toBe(`note ${String(from)}`);
            expect(Math.abs(adjustment.getValue() - value)).toBeLessThanOrEqual(44);
            await userEvent.keyboard("{ArrowDown}");
            expect(getFocusedText(window)).toBe(moved[to + 1]);
        });
    });

    it("follows a row of a long tree through a second change that removes its neighbor", async () => {
        const ids = Array.from({ length: 1000 }, (_, index) => `note ${String(index)}`);
        const moved = ids.toSpliced(1, 1).toSpliced(600, 0, "note 1");
        const { window, change, changeAtOnce } = await renderNotes(FolderList);
        await change(ids);
        await focusNote(window, "note 1");

        await act(() => {
            changeAtOnce(moved);
            changeAtOnce(moved.filter((id) => id !== "note 2"));
        });

        await frames(window, 10);
        expect(getFocusedText(window)).toBe("note 1");
    });

    it("follows a row that moves as the view scrolls far away", async () => {
        const ids = Array.from({ length: 1000 }, (_, index) => `note ${String(index)}`);
        const { window, adjustment, change, changeAtOnce } = await renderNotes(FolderList);
        await change(ids);
        await focusNote(window, "note 1");

        await act(() => {
            changeAtOnce(ids.toSpliced(1, 1).toSpliced(3, 0, "note 1"));
            adjustment.setValue(20_000);
        });

        await frames(window, 10);
        expect(getFocusedText(window)).toBe("note 1");
        expect(adjustment.getValue()).toBe(20_000);
    });

    it("follows a row that moves as another folder expands", async () => {
        const later = toNotes(Array.from({ length: 600 }, (_, index) => `later ${String(index)}`));

        const Folders: View = ({ ids }) => (
            <ListView
                items={[{ id: "folder", value: "folder", children: later }, ...toFolders(ids)]}
                expandedIds={ids[1] === "note 1" ? [] : ["folder"]}
                renderItem={renderNote}
            />
        );

        const { window, change } = await renderNotes(Folders);
        await focusNote(window, "note 1");
        await change(moveNote(1, 3));
        expect(getFocusedText(window)).toBe("note 1");
    });

    const openFolderViews: [string, View][] = [
        ["ListView", ({ ids }) => <ListView items={toFolders(ids)} expandedIds={ids} renderItem={renderNote} />],
        ["GtkListView through useTreeListModel", ({ ids }) => <NativeNotes notes={toFolders(ids)} autoexpand />],
    ];

    describe.each(openFolderViews)("with its folders open in a %s", (_name, Folders) => {
        it.each([
            ["up", 0],
            ["down", 8],
            ["far down", 200],
        ])("follows a child of a folder that moves %s", async (_move, to) => {
            const ids = Array.from({ length: 300 }, (_, index) => `note ${String(index)}`);
            const { window, adjustment, change } = await renderNotes(Folders);
            await change(ids);
            await focusNote(window, "note 1 child");

            await act(() => {
                adjustment.setValue(900);
            });

            await frames(window, 3);
            await change(ids.toSpliced(1, 1).toSpliced(to, 0, "note 1"));
            expect(getFocusedText(window)).toBe("note 1 child");
            expect(Math.abs(adjustment.getValue() - 900)).toBeLessThanOrEqual(2 * 44);
            await userEvent.keyboard("{ArrowUp}");
            expect(getFocusedText(window)).toBe("note 1");
        });
    });

    it("keeps the state of a moved row of a long tree", async () => {
        const Editor = ({ item }: { item: string }) => {
            const [text, setText] = useState(item);

            return <GtkEntry name={item} text={text} onChanged={(entry) => setText(entry.getText())} />;
        };

        const Editors: View = ({ ids }) => (
            <ListView items={toFolders(ids)} renderItem={({ item }) => <Editor item={item} />} />
        );

        const ids = Array.from({ length: 1000 }, (_, index) => `note ${String(index)}`);
        const { window, change } = await renderNotes(Editors);
        await change(ids);
        const entry = screen.getByName("note 2", { as: Gtk.Entry });

        await act(() => {
            entry.grabFocus();
        });

        await userEvent.keyboard("{End}!");
        await change(["note 2", ...ids.toSpliced(2, 1)]);
        await userEvent.keyboard("?");
        expect(window.getRoot()?.getFocus()?.isAncestor(entry)).toBe(true);
        expect(entry.getText()).toBe("note 2!?");
    });

    it("follows a row that loses its focused button as it moves", async () => {
        const Dismissable: View = ({ ids }) => (
            <ListView
                items={toFolders(ids)}
                renderItem={({ item }) => (
                    <GtkBox heightRequest={40}>
                        <GtkLabel label={item} />
                        {item === "note 1" && ids[1] === item && <GtkCheckButton name="dismiss" />}
                    </GtkBox>
                )}
            />
        );

        const { window, change } = await renderNotes(Dismissable);

        await act(() => {
            screen.getByName("dismiss").grabFocus();
        });

        await change(moveNote(1, 3));
        expect(getFocusedText(window)).toBe("note 1");
    });

    it("stays in a row that moves in a tree inside a row of another tree", async () => {
        const NestedTree: View = ({ ids }) => (
            <ListView
                items={[{ id: "folder", value: "folder", children: toNotes(["page"]) }]}
                expandedIds={["folder"]}
                renderItem={({ item }) =>
                    item === "page" ? (
                        <ListView
                            items={toFolders(ids)}
                            renderItem={({ item: note }) => <GtkEntry name={note} text={note} />}
                        />
                    ) : (
                        <GtkLabel label={item} />
                    )
                }
            />
        );

        const { change } = await renderNotes(NestedTree);
        const entry = screen.getByName("note 1", { as: Gtk.Entry });

        await act(() => {
            entry.grabFocus();
        });

        await change(moveNote(1, 3));
        await userEvent.keyboard("{End}!");
        expect(entry).toBeRooted();
        expect(entry.getText()).toBe("note 1!");
    });

    it("starts from the moved row when a key is pressed before the next frame", async () => {
        const { window, changeNow } = await renderNotes(FolderList);
        await focusNote(window, "note 1");
        await changeNow(moveNote(1, 3));
        await changeNow(moveNote(1, 0));
        expect(getFocusedText(window)).toBe("note 1");
        await userEvent.keyboard("{ArrowDown}");
        expect(getFocusedText(window)).toBe("note 0");
    });

    it.each(treeViews.slice(0, 3))(
        "moves on from a row far out of view before the next frame in a %s",
        async (_name, View) => {
            const { window, view, change, changeNow } = await renderNotes(View);
            const ids = Array.from({ length: 300 }, (_, index) => `note ${String(index)}`);
            const moved = ids.toSpliced(1, 1).toSpliced(200, 0, "note 1");
            await change(ids);
            await focusRow(window, view, 1);
            await changeNow(moved);
            await userEvent.keyboard("{ArrowDown}");
            await frames(window, 10);
            expect(getFocusedText(window)).toBe("note 201");
        },
    );

    it("keeps the scroll position of a viewport around it", async () => {
        const Page: View = ({ ids }) => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkLabel label="Notes" />
                <FolderList ids={ids} />
            </GtkBox>
        );

        const { window, adjustment, change } = await renderNotes(Page);
        await focusNote(window, "note 1");

        await act(() => {
            adjustment.setValue(605);
        });

        await frames(window, 3);
        await change(moveNote(1, 3));
        expect(getFocusedText(window)).toBe("note 1");
        expect(adjustment.getValue()).toBe(605);
    });

    it("follows its end when items arrive as the focused row moves", async () => {
        const Log: View = ({ ids }) => <ListView items={toFolders(ids)} renderItem={renderNote} shouldStickToEnd />;
        const { window, adjustment, change } = await renderNotes(Log);
        await focusNote(window, "note 27");
        const later = Array.from({ length: 400 }, (_, index) => `note ${String(index + 30)}`);
        await change([...moveNote(27, 25), ...later]);
        expect(getFocusedText(window)).toBe("note 27");
        expect(adjustment.getUpper()).toBeGreaterThanOrEqual(400 * 40);
        expect(adjustment.getValue()).toBe(adjustment.getUpper() - adjustment.getPageSize());
    });

    it.each([
        ["start", 0, 29, { shouldStickToStart: true }],
        ["end", 29, 0, { shouldStickToEnd: true }],
    ])("stays at its %s when the focused row leaves it", async (_edge, from, to, props) => {
        const Tree: View = ({ ids }) => <ListView items={toFolders(ids)} renderItem={renderNote} {...props} />;
        const { window, adjustment, change } = await renderNotes(Tree);
        const value = adjustment.getValue();
        await focusNote(window, `note ${String(from)}`);
        await change(moveNote(from, to));
        expect(getFocusedText(window)).toBe(`note ${String(from)}`);
        expect(adjustment.getValue()).toBe(value);
    });
});

describe("a handler of items-changed that moves the focus", () => {
    const onItems = (
        view: Gtk.ListView | null,
        move: (view: Gtk.ListView, position: number) => void,
    ): ((position: number) => void) => {
        return (position) => {
            if (view !== null) {
                move(view, position);
            }
        };
    };

    const goTo = (view: Gtk.ListView, position: number): void => {
        view.scrollTo(position, Gtk.ListScrollFlags.FOCUS, null);
    };

    const Followed: View = ({ ids }) => {
        const [view, setView] = useState<Gtk.ListView | null>(null);
        useSignal(view?.getModel() ?? null, "items-changed", onItems(view, goTo));

        return <ListView ref={setView} items={toNotes(ids)} renderItem={renderNote} />;
    };

    const FollowedNative: View = ({ ids }) => {
        const [view, setView] = useState<Gtk.ListView | null>(null);
        const model = useListModel(toNotes(ids), { key: (note) => note.id });
        const [factory, cells] = useItemFactory<Note>(({ item }) => renderNote({ item: item.value }));
        useSignal(model, "items-changed", onItems(view, goTo));

        return (
            <>
                <GtkListView ref={setView} model={<GtkNoSelection model={model} />} factory={factory} />
                {cells}
            </>
        );
    };

    const FollowedTree: View = ({ ids }) => {
        const [view, setView] = useState<Gtk.ListView | null>(null);

        const goToLast = (list: Gtk.ListView): void => {
            goTo(list, (list.getModel()?.getNItems() ?? 0) - 1);
        };

        useSignal(view?.getModel() ?? null, "items-changed", onItems(view, goToLast), { isAfter: true });

        return <ListView ref={setView} items={toFolders(ids)} renderItem={renderNote} />;
    };

    it.each([
        ["ListView", Followed],
        ["GtkListView through useListModel", FollowedNative],
    ])("leaves it on the new row of a %s", async (_name, View) => {
        const { window, view, change } = await renderNotes(View);
        await focusRow(window, view, 2);
        await change([...NOTES, "note 30"]);
        expect(getFocusedText(window)).toBe("note 30");
    });

    it("leaves it there when the same change moves the row that had it", async () => {
        const { window, change } = await renderNotes(FollowedTree);
        await focusNote(window, "note 1");
        await change([...moveNote(1, 3), "note 30"]);
        expect(getFocusedText(window)).toBe("note 30");
    });

    it("leaves it on a widget outside the list", async () => {
        const entry = createRef<Gtk.Entry>();

        const FollowedByEntry: View = ({ ids }) => {
            const [view, setView] = useState<Gtk.ListView | null>(null);

            useSignal(view?.getModel() ?? null, "items-changed", () => {
                mounted(entry).grabFocus();
            });

            return (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkEntry ref={entry} />
                    <ListView ref={setView} name="notes" items={toNotes(ids)} renderItem={renderNote} />
                </GtkBox>
            );
        };

        const { window, change } = await renderNotes(FollowedByEntry);
        await focusRow(window, screen.getByName("notes"), 2);
        await change(NOTES.with(2, "saved"));
        expect(mounted(entry)).toHaveFocus();
    });
});

describe("a focused row that a change gives a new cell", () => {
    const NativeChecks = ({ ids, kind }: ViewProps & { kind: "list" | "grid" | "column" }): ReactNode => {
        const model = useListModel(ids, { key: (id) => id });
        const [numbers, numberCells] = useItemFactory<string>(() => <GtkCheckButton label="number" />);
        const [factory, cells] = useItemFactory<string>(renderCheck);
        const selection = <GtkNoSelection model={model} />;

        return (
            <>
                {kind === "list" && <GtkListView model={selection} factory={factory} />}
                {kind === "grid" && <GtkGridView model={selection} factory={factory} />}
                {kind === "column" && (
                    <GtkColumnView model={selection}>
                        <GtkColumnViewColumn title="Number" factory={numbers} />
                        <GtkColumnViewColumn title="Note" factory={factory} />
                    </GtkColumnView>
                )}
                {numberCells}
                {cells}
            </>
        );
    };

    const checkViews: [string, View][] = [
        ["GtkListView through useItemFactory", ({ ids }) => <NativeChecks ids={ids} kind="list" />],
        ["GtkGridView through useItemFactory", ({ ids }) => <NativeChecks ids={ids} kind="grid" />],
        ["GtkColumnView through useItemFactory", ({ ids }) => <NativeChecks ids={ids} kind="column" />],
        [
            "ColumnView",
            ({ ids }) => (
                <ColumnView
                    items={toNotes(ids)}
                    columns={[
                        { id: "number", title: "Number", renderCell: () => <GtkCheckButton label="number" /> },
                        { id: "note", title: "Note", renderCell: renderCheck },
                    ]}
                />
            ),
        ],
    ];

    const checkNamed = (name: string): Gtk.CheckButton =>
        screen.getByRole(Gtk.AccessibleRole.CHECKBOX, { name, as: Gtk.CheckButton });

    it.each(checkViews)("passes the keys to the cell that replaced the focused one in a %s", async (_name, View) => {
        const { rerender } = await render(<View ids={["inbox", "sent"]} />);

        await act(() => {
            checkNamed("inbox").grabFocus();
        });

        await rerender(<View ids={["milk", "sent"]} />);
        expect(checkNamed("milk")).toHaveFocus();
        await userEvent.keyboard(" ");
        expect(checkNamed("milk")).toBeChecked();
    });

    it.each(checkViews)("moves it into the next row of a %s when its row leaves out of view", async (_name, View) => {
        const ids = Array.from({ length: 1000 }, (_, index) => `note ${String(index)}`);
        const { window, adjustment, change } = await renderNotes(View);
        await change(ids);

        await act(() => {
            checkNamed("note 1").grabFocus();
        });

        await act(() => {
            adjustment.setValue(5000);
        });

        await frames(window, 3);
        await change(ids.toSpliced(1, 1));
        const focus = window.getRoot()?.getFocus();
        expect(focus instanceof Gtk.CheckButton ? focus.getLabel() : null).toBe("note 2");
    });

    it("passes the keys to the new cell of the app's own model", async () => {
        const model = Gtk.StringList.new(["inbox", "sent"]);

        const Checks = (): ReactNode => {
            const [factory, cells] = useItemFactory<Gtk.StringObject>(({ item }) =>
                renderCheck({ item: item.getString() }),
            );

            return (
                <>
                    <GtkListView model={<GtkNoSelection model={model} />} factory={factory} />
                    {cells}
                </>
            );
        };

        await render(<Checks />);

        await act(() => {
            checkNamed("inbox").grabFocus();
        });

        await act(() => {
            model.splice(0, 1, ["milk"]);
        });

        await frames(checkNamed("milk"), 3);
        await userEvent.keyboard(" ");
        expect(checkNamed("milk")).toBeChecked();
    });

    const revisedViews: [string, View][] = [
        [
            "ListView",
            ({ ids: [revision = "", ...ids] }) => (
                <ListView
                    items={toFolders(ids)}
                    renderItem={({ item }) => <GtkCheckButton key={revision} label={item} heightRequest={40} />}
                />
            ),
        ],
        [
            "GtkListView through useTreeListModel",
            ({ ids: [revision = "", ...ids] }) => <NativeNotes notes={toFolders(ids)} revision={revision} />,
        ],
    ];

    it.each(revisedViews)("keeps the row of a %s when every cell is replaced", async (_name, View) => {
        const { window, view, change } = await renderNotes(View);
        await change(["first", ...NOTES]);
        await focusRow(window, view, 2);
        await change(["second", ...NOTES]);
        expect(getFocusedText(window)).toBe("note 2");
        await userEvent.keyboard("{ArrowDown}");
        expect(getFocusedText(window)).toBe("note 3");
    });

    it.each(revisedViews)(
        "keeps the row of a %s that moves right before every cell is replaced",
        async (_name, View) => {
            const ids = Array.from({ length: 300 }, (_, index) => `note ${String(index)}`);
            const moved = ids.toSpliced(290, 1).toSpliced(3, 0, "note 290");
            const { window, view, adjustment, change, changeAtOnce } = await renderNotes(View);
            await change(["first", ...ids]);
            await focusRow(window, view, 290);

            await act(() => {
                adjustment.setValue(0);
            });

            await frames(window, 3);

            await act(() => {
                changeAtOnce(["first", ...moved]);
                changeAtOnce(["second", ...moved]);
            });

            await frames(window, 10);
            expect(getFocusedText(window)).toBe("note 290");
            await userEvent.keyboard("{ArrowDown}");
            expect(getFocusedText(window)).toBe("note 3");
        },
    );

    it("keeps the row of an app-built tree that gains its first child as rows arrive above it", async () => {
        const Tree: View = ({ ids }) => (
            <NativeNotes
                notes={toNotes(ids).map((note, index) =>
                    note.id === "note 100" && index > 100 ? { ...note, children: toNotes(["child"]) } : note,
                )}
                autoexpand
            />
        );

        const ids = Array.from({ length: 220 }, (_, index) => `note ${String(index)}`);
        const later = Array.from({ length: 20 }, (_, index) => `later ${String(index)}`);
        const { window, view, change } = await renderNotes(Tree);
        await change(ids);
        await focusRow(window, view, 100);
        await change(ids.toSpliced(100, 0, ...later));
        expect(getFocusedText(window)).toBe("note 100");
        await userEvent.keyboard("{ArrowDown}");
        expect(getFocusedText(window)).toBe("child");
    });

    it("opens a focused folder with the keyboard once it has its first child", async () => {
        const Folder = ({ files }: { files: string[] }): ReactNode => {
            const model = useTreeListModel([{ name: "folder", files }], {
                key: ({ name }) => name,
                getChildren: (item) =>
                    item.files.length === 0 ? null : item.files.map((name) => ({ name, files: [] })),
            });

            const [factory, cells] = useItemFactory<{ name: string }>(({ item, row }) => (
                <GtkTreeExpander listRow={row}>
                    <GtkLabel label={item.name} />
                </GtkTreeExpander>
            ));

            return (
                <>
                    <GtkListView model={<GtkNoSelection model={model} />} factory={factory} />
                    {cells}
                </>
            );
        };

        const { rerender } = await render(<Folder files={[]} />);
        await userEvent.keyboard("{Tab}");
        await rerender(<Folder files={["file"]} />);
        await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
        expect(await screen.findByText("file")).toBeVisible();
    });
});
