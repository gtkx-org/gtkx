import type * as GObject from "@gtkx/gi/gobject";
import {
    type HeaderFactoryRenderArgs,
    type ItemFactoryRenderArgs,
    ItemObject,
    useFlattenListModel,
    useHeaderFactory,
    useItemFactory,
    useTreeListModel,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkSingleSelection,
    GtkTreeExpander,
} from "@gtkx/jsx/gtk";
import { useProperty } from "@gtkx/react";
import { act, render, renderHook, waitFor } from "@gtkx/testing";
import {
    Component,
    createRef,
    type ReactNode,
    type RefObject,
    useCallback,
    useEffect,
    useLayoutEffect,
    useState,
} from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../testing/tests/criticals.js";
import { listRowByName } from "./helpers/expanders.js";
import { unfinalized, watch } from "./helpers/model-release.js";
import { labelTexts } from "./helpers/row-texts.js";
import { countRepeatedItems, getItemKeys, getTreeRow } from "./helpers/selection-model.js";

type Row = { id: string; text: string };
type Group = { id: string; title: string; rows: Row[] };
type Folder = { name: string; children: readonly Folder[] | null };
type Splice = [position: number, removed: number, added: number];
type GroupLog = { headerMounts: string[]; splices: Splice[] };

type GroupListProps = {
    groups: Group[];
    log: GroupLog;
    selectionRef?: RefObject<Gtk.SingleSelection | null> | undefined;
};

const extension = (object: GObject.Object | null): string =>
    object instanceof Gtk.StringObject ? (object.getString()?.split(".").at(-1) ?? "") : "";

const groupKey = (group: Group): string => group.id;
const groupRows = (group: Group): Row[] => group.rows;
const rowKey = (row: Row): string => row.id;
const folderKey = (folder: Folder): string => folder.name;
const folderChildren = (folder: Folder): readonly Folder[] | null => folder.children;
const renderRow = ({ item }: ItemFactoryRenderArgs<Row>): ReactNode => <GtkLabel label={item.text} />;

const renderFolder = ({ item, row }: ItemFactoryRenderArgs<Folder>): ReactNode => (
    <GtkTreeExpander listRow={row}>
        <GtkLabel label={item.name} />
    </GtkTreeExpander>
);

const group = (id: string, title: string, rows: Row[]): Group => ({ id, title, rows });
const rows = (...ids: string[]): Row[] => ids.map((id) => ({ id, text: id }));

const numberedRows = (name: string, count: number): Row[] =>
    rows(...Array.from({ length: count }, (_, index) => `${name} ${String(index)}`));

const numberedGroups = (name: string, count: number): Group[] =>
    Array.from({ length: count }, (_, index) => {
        const id = `${name} ${String(index)}`;

        return group(id, id, numberedRows(id, 1000));
    });

const folder = (name: string, children: readonly Folder[] | null = null): Folder => ({ name, children });

function ExtensionHeader({ item, listHeader }: HeaderFactoryRenderArgs<GObject.Object, undefined>): ReactNode {
    const count = useProperty(listHeader, "nItems");

    return <GtkLabel label={`Header ${extension(item)} (${String(count)})`} />;
}

function Files(): ReactNode {
    const [files] = useState(
        () =>
            new Gtk.SortListModel({
                model: Gtk.StringList.new(["a.txt", "b.txt", "c.ogg", "d.png"]),
                sectionSorter: Gtk.CustomSorter.new((a, b) => extension(a).localeCompare(extension(b))),
            }),
    );

    const renderFile = useCallback(
        ({ item }: ItemFactoryRenderArgs<GObject.Object>) => <GtkLabel label={`File ${extension(item)}`} />,
        [],
    );

    const renderHeader = useCallback(
        (args: HeaderFactoryRenderArgs<GObject.Object, undefined>) => <ExtensionHeader {...args} />,
        [],
    );

    const [factory, cells] = useItemFactory(renderFile);
    const [headerFactory, headers] = useHeaderFactory(renderHeader);

    return (
        <>
            <GtkScrolledWindow heightRequest={400}>
                <GtkListView model={<GtkNoSelection model={files} />} factory={factory} headerFactory={headerFactory} />
            </GtkScrolledWindow>
            {cells}
            {headers}
        </>
    );
}

function GroupHeader({ title, log }: { title: string; log: GroupLog }): ReactNode {
    const [initial] = useState(title);

    useEffect(() => {
        log.headerMounts.push(initial);
    }, [log, initial]);

    return <GtkLabel label={`${title}:${initial}`} />;
}

const useGroups = (groups: Group[]): Gtk.FlattenListModel =>
    useFlattenListModel(groups, { key: groupKey, getItems: groupRows, itemKey: rowKey });

function GroupList({ groups, log, selectionRef }: GroupListProps): ReactNode {
    const model = useGroups(groups);

    const renderHeader = useCallback(
        ({ section }: HeaderFactoryRenderArgs<Row, Group>) => <GroupHeader title={section?.title ?? ""} log={log} />,
        [log],
    );

    const [factory, cells] = useItemFactory(renderRow);
    const [headerFactory, headers] = useHeaderFactory(renderHeader);

    useLayoutEffect(() => {
        const handler = model.connect("items-changed", (position: number, removed: number, added: number) => {
            log.splices.push([position, removed, added]);
        });

        return () => {
            model.disconnect(handler);
        };
    }, [model, log]);

    return (
        <>
            <GtkScrolledWindow minContentHeight={300} maxContentHeight={300} minContentWidth={200}>
                <GtkListView
                    model={<GtkSingleSelection ref={selectionRef} model={model} />}
                    factory={factory}
                    headerFactory={headerFactory}
                />
            </GtkScrolledWindow>
            {cells}
            {headers}
        </>
    );
}

function FolderTree({
    folders,
    viewRef,
}: {
    folders: Folder[];
    viewRef?: RefObject<Gtk.ListView | null> | undefined;
}): ReactNode {
    const model = useTreeListModel(folders, { key: folderKey, getChildren: folderChildren });
    const [factory, cells] = useItemFactory(renderFolder);

    return (
        <>
            <GtkScrolledWindow minContentHeight={300} maxContentHeight={300} minContentWidth={200}>
                <GtkListView ref={viewRef} model={<GtkNoSelection model={model} />} factory={factory} />
            </GtkScrolledWindow>
            {cells}
        </>
    );
}

const rootSplices = (view: Gtk.ListView | null): Splice[] => {
    const selection = view?.getModel();
    const tree = selection instanceof Gtk.NoSelection ? selection.getModel() : null;
    const root = tree instanceof Gtk.TreeListModel ? tree.getModel() : null;

    if (root === null) {
        throw new TypeError("Expected the view to show a tree list model");
    }

    const splices: Splice[] = [];

    root.connect("items-changed", (position: number, removed: number, added: number) => {
        splices.push([position, removed, added]);
    });

    return splices;
};

const expandAll = async (...names: string[]): Promise<void> => {
    await act(() => {
        for (const name of names) {
            listRowByName(name).setExpanded(true);
        }
    });
};

const renderGroups = async (groups: Group[], selectionRef?: RefObject<Gtk.SingleSelection | null>) => {
    const log: GroupLog = { headerMounts: [], splices: [] };
    const draw = (next: Group[]): ReactNode => <GroupList groups={next} log={log} selectionRef={selectionRef} />;
    const { rerender, container } = await render(draw(groups));

    return {
        log,
        container,
        to: async (next: Group[]) => {
            log.headerMounts.length = 0;
            log.splices.length = 0;
            await rerender(draw(next));
        },
    };
};

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
    override state = { hasError: false };

    static getDerivedStateFromError(): { hasError: boolean } {
        return { hasError: true };
    }

    override render(): ReactNode {
        return this.state.hasError ? <GtkLabel label="Failed" /> : this.props.children;
    }
}

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("useHeaderFactory", () => {
    it("renders a header per section of a sort model with a section sorter", async () => {
        const { container } = await render(<Files />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual([
                "Header ogg (1)",
                "File ogg",
                "Header png (1)",
                "File png",
                "Header txt (2)",
                "File txt",
                "File txt",
            ]);
        });
    });
});

describe("useFlattenListModel", () => {
    it("renders each section's header with its section and splices only the rows that change", async () => {
        const fruit = group("fruit", "Fruit", rows("apple", "pear"));
        const veg = group("veg", "Veg", rows("leek"));
        const list = await renderGroups([fruit, veg]);

        await waitFor(() => {
            expect(labelTexts(list.container)).toEqual(["Fruit:Fruit", "apple", "pear", "Veg:Veg", "leek"]);
        });

        await list.to([
            { ...fruit, title: "Fruits" },
            { ...veg, rows: [...rows("kale"), ...veg.rows] },
        ]);

        await waitFor(() => {
            expect(labelTexts(list.container)).toEqual(["Fruits:Fruit", "apple", "pear", "Veg:Veg", "kale", "leek"]);
        });

        expect(list.log.splices).toEqual([[2, 0, 1]]);
        expect(list.log.headerMounts).toEqual([]);
    });

    it("announces a whole section when rows join its end before another section, and keeps its selected row", async () => {
        const selectionRef = createRef<Gtk.SingleSelection>();
        const fruit = group("fruit", "Fruit", rows("apple", "pear"));
        const veg = group("veg", "Veg", rows("leek", "bean"));
        const list = await renderGroups([fruit, veg], selectionRef);

        await act(() => {
            selectionRef.current?.setSelected(1);
        });

        await list.to([{ ...fruit, rows: [...fruit.rows, ...rows("plum")] }, veg]);

        await waitFor(() => {
            expect(labelTexts(list.container)).toEqual([
                "Fruit:Fruit",
                "apple",
                "pear",
                "plum",
                "Veg:Veg",
                "leek",
                "bean",
            ]);
        });

        expect(list.log.splices).toEqual([[0, 2, 3]]);
        const selected = selectionRef.current?.getSelectedItem();
        expect(selected instanceof ItemObject ? selected.key : null).toBe("pear");
        await list.to([fruit, { ...veg, rows: [...veg.rows, ...rows("kale")] }]);

        await waitFor(() => {
            expect(labelTexts(list.container)).toEqual([
                "Fruit:Fruit",
                "apple",
                "pear",
                "Veg:Veg",
                "leek",
                "bean",
                "kale",
            ]);
        });

        expect(list.log.splices).toEqual([
            [5, 0, 1],
            [2, 1, 0],
        ]);
    });

    it("removes the rows it shows from neighboring sections without adding the rows between them again", async () => {
        const selectionRef = createRef<Gtk.SingleSelection>();
        const names = ["a", "b", "c", "d"];
        const full = names.map((name) => group(name, name, rows(`${name}1`, `${name}2`, `${name}3`)));
        const list = await renderGroups(full, selectionRef);

        await act(() => {
            selectionRef.current?.setSelected(7);
        });

        await list.to(
            full
                .filter(({ id }) => id !== "b")
                .map((entry) => ({ ...entry, rows: entry.rows.filter(({ id }) => id.endsWith("2")) })),
        );

        await waitFor(() => {
            expect(labelTexts(list.container)).toEqual(["a:a", "a2", "c:c", "c2", "d:d", "d2"]);
        });

        const selected = selectionRef.current?.getSelectedItem();
        expect(list.log.splices.filter(([, , added]) => added > 0)).toEqual([]);
        expect(selected instanceof ItemObject ? selected.key : null).toBe("c2");
    });

    it("gives way to an error boundary when a section repeats a key after another section changed", async () => {
        const log: GroupLog = { headerMounts: [], splices: [] };

        const page = (groups: Group[]): ReactNode => (
            <ErrorBoundary>
                <GroupList groups={groups} log={log} />
            </ErrorBoundary>
        );

        const { container, rerender } = await render(
            page([group("fruit", "Fruit", rows("apple", "pear", "plum")), group("veg", "Veg", rows("leek"))]),
        );

        await rerender(page([group("fruit", "Fruit", rows("pear")), group("veg", "Veg", rows("leek", "leek"))]));
        expect(labelTexts(container)).toEqual(["Failed"]);
    });

    it("gives each section with the same key its own rows in production, also when they move", async () => {
        vi.stubEnv("NODE_ENV", "production");
        const selectionRef = createRef<Gtk.SingleSelection>();
        const repeated = [group("g", "Fruit", rows("apple", "apple")), group("g", "Veg", rows("leek"))];
        const other = group("o", "Other", rows("salt"));
        const list = await renderGroups([...repeated, other], selectionRef);
        expect(getItemKeys(selectionRef.current)).toEqual(["apple", "apple", "leek", "salt"]);
        await list.to([other, ...repeated]);
        expect(getItemKeys(selectionRef.current)).toEqual(["salt", "apple", "apple", "leek"]);
        expect(countRepeatedItems(selectionRef.current)).toBe(0);
    });

    it("moves a section among 2,000 rows in one splice that keeps its selected row", async () => {
        const selectionRef = createRef<Gtk.SingleSelection>();

        const groups = Array.from({ length: 20 }, (_, section) =>
            group(
                `s${String(section)}`,
                `Section ${String(section)}`,
                rows(...Array.from({ length: 100 }, (_, row) => `${String(section)}-${String(row)}`)),
            ),
        );

        const list = await renderGroups(groups, selectionRef);

        await act(() => {
            selectionRef.current?.setSelected(510);
        });

        await list.to([...groups.slice(0, 5), ...groups.slice(6, 7), ...groups.slice(5, 6), ...groups.slice(7)]);
        const selected = selectionRef.current?.getSelectedItem();
        expect(list.log.splices).toEqual([[500, 200, 200]]);
        expect(selectionRef.current?.getSelected()).toBe(610);
        expect(selected instanceof ItemObject ? selected.key : null).toBe("5-10");
    });

    it("splices each section on its own when a moved section crosses more than 4,096 rows", async () => {
        const groups = Array.from({ length: 3 }, (_, section) =>
            group(
                `s${String(section)}`,
                `Section ${String(section)}`,
                rows(...Array.from({ length: 2100 }, (_, row) => `${String(section)}-${String(row)}`)),
            ),
        );

        const list = await renderGroups(groups);
        await list.to([...groups.slice(2), ...groups.slice(0, 2)]);

        expect(list.log.splices).toEqual([
            [0, 2100, 2100],
            [2100, 2100, 2100],
            [4200, 2100, 2100],
        ]);
    });

    it("never shows one object at two positions while a section crosses more than 4,096 rows", async () => {
        const groups = numberedGroups("group", 5);
        const { result, rerender } = await renderHook(useGroups, { initialProps: groups });
        const repeated: number[] = [countRepeatedItems(result.current)];

        result.current.connect("items-changed", () => {
            repeated.push(countRepeatedItems(result.current));
        });

        await rerender([...groups.slice(4), ...groups.slice(0, 4)]);
        expect(repeated).toEqual([0, 0, 0]);
    });
});

describe("useTreeListModel", () => {
    it("gives each item with the same key its own children in production", async () => {
        vi.stubEnv("NODE_ENV", "production");
        const folders = [folder("src", [folder("app")]), folder("src", [folder("lib")])];

        const { result } = await renderHook(() =>
            useTreeListModel(folders, { key: folderKey, getChildren: folderChildren, autoexpand: true }),
        );

        const names = Array.from({ length: result.current.getNItems() }, (_, position) => {
            const item = getTreeRow(result.current, position).getItem();

            return item instanceof ItemObject ? (item as ItemObject<Folder>).value.name : null;
        });

        expect(names).toEqual(["src", "app", "src", "lib"]);
    });

    it("shows an expander for a row whose children are still empty and fills it when they arrive", async () => {
        const { container, rerender } = await render(
            <FolderTree folders={[folder("docs", []), folder("notes.txt")]} />,
        );

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["docs", "notes.txt"]);
        });

        expect(listRowByName("docs")).toHaveObjectProperty("expandable", true);
        expect(listRowByName("notes.txt")).toHaveObjectProperty("expandable", false);

        await act(() => {
            listRowByName("docs").setExpanded(true);
        });

        await rerender(
            <FolderTree folders={[folder("docs", [folder("a.txt"), folder("b.txt")]), folder("notes.txt")]} />,
        );

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["docs", "a.txt", "b.txt", "notes.txt"]);
        });
    });

    it("moves a row in two small splices that leave the expanded rows it crosses in place", async () => {
        const viewRef = createRef<Gtk.ListView>();
        const [a, b, c] = [folder("a", [folder("a1")]), folder("b", [folder("b1")]), folder("c")];
        const { container, rerender } = await render(<FolderTree folders={[a, b, c]} viewRef={viewRef} />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["a", "b", "c"]);
        });

        await expandAll("a", "b");
        const [rowA, rowB] = [listRowByName("a"), listRowByName("b")];
        const splices = rootSplices(viewRef.current);
        await rerender(<FolderTree folders={[c, a, b]} viewRef={viewRef} />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["c", "a", "a1", "b", "b1"]);
        });

        expect(splices).toEqual([
            [0, 0, 1],
            [3, 1, 0],
        ]);

        expect(listRowByName("a")).toBe(rowA);
        expect(listRowByName("b")).toBe(rowB);
    });

    it("keeps the rows a re-sort leaves in order with their expansion, and gives the moved rows new rows", async () => {
        const names = ["a", "b", "c", "d", "e"];
        const folders = new Map(names.map((name) => [name, folder(name, [folder(`${name}1`)])]));
        const ordered = (...order: string[]): Folder[] => order.flatMap((name) => folders.get(name) ?? []);
        const { container, rerender } = await render(<FolderTree folders={ordered(...names)} />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(names);
        });

        await expandAll(...names);
        const rows = new Map(names.map((name) => [name, listRowByName(name)]));
        await rerender(<FolderTree folders={ordered("b", "d", "a", "e", "c")} />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["b", "b1", "d", "d1", "a", "e", "e1", "c"]);
        });

        for (const name of ["b", "d", "e"]) {
            expect(listRowByName(name)).toBe(rows.get(name));
        }

        for (const name of ["a", "c"]) {
            expect(listRowByName(name)).not.toBe(rows.get(name));
            expect(listRowByName(name)).toHaveObjectProperty("expanded", false);
        }
    });

    it("removes the rows it shows from a tree's branches, keeps the rows between them, then announces the new values", async () => {
        const viewRef = createRef<Gtk.ListView>();
        const names = ["a", "b", "c", "d"];
        const full = names.map((name) => folder(name, [folder(`${name}1`), folder(`${name}2`), folder(`${name}3`)]));
        const { container, rerender } = await render(<FolderTree folders={full} viewRef={viewRef} />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(names);
        });

        await expandAll(...names);
        const kept = new Map(["a", "c", "d", "c2"].map((name) => [name, listRowByName(name)]));
        const splices: Splice[] = [];

        viewRef.current?.getModel()?.connect("items-changed", (position, removed, added) => {
            splices.push([position, removed, added]);
        });

        await rerender(
            <FolderTree
                folders={["a", "c", "d"].map((name) => folder(name, [folder(`${name}2`)]))}
                viewRef={viewRef}
            />,
        );

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["a", "a2", "c", "c2", "d", "d2"]);
        });

        expect(splices.slice(0, -1).filter(([, , added]) => added > 0)).toEqual([]);
        expect(splices.at(-1)).toEqual([0, 6, 6]);

        for (const [name, row] of kept) {
            expect(listRowByName(name)).toBe(row);
        }
    });

    it("signals a row again when it turns from a leaf into a row that can expand, and back", async () => {
        const { container, rerender } = await render(
            <FolderTree folders={[folder("docs", [folder("a.txt")]), folder("notes")]} />,
        );

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["docs", "notes"]);
        });

        expect(listRowByName("notes")).toHaveObjectProperty("expandable", false);
        await rerender(<FolderTree folders={[folder("docs"), folder("notes", [folder("b.txt")])]} />);

        await waitFor(() => {
            expect(listRowByName("docs")).toHaveObjectProperty("expandable", false);
            expect(listRowByName("notes")).toHaveObjectProperty("expandable", true);
        });
    });
});

describe("released models", () => {
    function ReleasedTree({ onModel }: { onModel: (model: GObject.Object) => void }): ReactNode {
        const model = useTreeListModel([folder("docs", [folder("a.txt")]), folder("notes")], {
            key: folderKey,
            getChildren: (item) => item.children,
            autoexpand: true,
        });

        const [factory, cells] = useItemFactory(renderFolder);

        useEffect(() => {
            onModel(model);
        }, [model, onModel]);

        return (
            <>
                <GtkListView model={<GtkNoSelection model={model} />} factory={factory} />
                {cells}
            </>
        );
    }

    function ReleasedGroups({ onModel }: { onModel: (model: GObject.Object) => void }): ReactNode {
        const model = useFlattenListModel([group("fruit", "Fruit", rows("apple"))], {
            key: (section) => section.id,
            getItems: (section) => section.rows,
            itemKey: (row) => row.id,
        });

        const [factory, cells] = useItemFactory(renderRow);

        useEffect(() => {
            onModel(model);
        }, [model, onModel]);

        return (
            <>
                <GtkListView model={<GtkNoSelection model={model} />} factory={factory} />
                {cells}
            </>
        );
    }

    const watchAll = (watched: Record<string, object | null | undefined>): string[] =>
        Object.entries(watched).map(([name, object]) => {
            if (object == null) {
                throw new TypeError(`Expected the ${name} to exist`);
            }

            return watch(name, object);
        });

    const watchTree = (model: GObject.Object): string[] => {
        if (!(model instanceof Gtk.TreeListModel)) {
            throw new TypeError("Expected a tree list model");
        }

        const row = model.getRow(0);

        return watchAll({
            tree: model,
            root: model.getModel(),
            row,
            item: row?.getItem(),
            children: row?.getChildren(),
        });
    };

    const watchGroups = (model: GObject.Object): string[] => {
        if (!(model instanceof Gtk.FlattenListModel)) {
            throw new TypeError("Expected a flatten list model");
        }

        return watchAll({
            flattened: model,
            sections: model.getModel(),
            section: model.getModelForItem(0),
            item: model.getItem(0),
        });
    };

    it.each([
        ["useTreeListModel", ReleasedTree, watchTree, "a.txt"],
        ["useFlattenListModel", ReleasedGroups, watchGroups, "apple"],
    ])("releases the models of %s once its component unmounts", async (_name, Released, watchModels, shown) => {
        const names: string[] = [];

        const { rerender, container } = await render(
            <Released
                onModel={(model) => {
                    names.push(...watchModels(model));
                }}
            />,
        );

        await waitFor(() => {
            expect(labelTexts(container)).toContain(shown);
        });

        await rerender(<GtkLabel label="Unmounted" />);
        expect(names).not.toHaveLength(0);
        expect(await unfinalized(names)).toEqual([]);
    });
});

describe("useFlattenListModel with many rows", () => {
    it.each<[string, Group[], Group[]]>([
        [
            "100 rows of a section by 9,000",
            [group("all", "All", numberedRows("old", 100))],
            [group("all", "All", numberedRows("new", 9000))],
        ],
        [
            "9,000 rows of a section by 5,000",
            [group("all", "All", numberedRows("old", 9000))],
            [group("all", "All", numberedRows("new", 5000))],
        ],
        ["nine sections of 1,000 rows by five", numberedGroups("old", 9), numberedGroups("new", 5)],
    ])("holds the new rows after replacing %s", async (_name, previous, next) => {
        const selectionRef = createRef<Gtk.SingleSelection>();
        const list = await renderGroups(previous, selectionRef);
        const criticals = await collectCriticals(() => list.to(next));
        expect(getItemKeys(selectionRef.current)).toEqual(next.flatMap(groupRows).map(rowKey));
        expect(criticals).toEqual([]);
    });
});
