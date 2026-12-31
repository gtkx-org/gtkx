import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import {
    type ItemFactoryRenderArgs,
    ItemObject,
    useFlattenListModel,
    useItemFactory,
    useListModel,
    useTreeListModel,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkCustomFilter,
    GtkCustomSorter,
    GtkFilterListModel,
    GtkLabel,
    GtkListView,
    GtkScrolledWindow,
    GtkSingleSelection,
    GtkSortListModel,
} from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { act, render } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useEffect } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type Task = { name: string; size: number };
type Project = { name: string; tasks: Task[] };
type SortFunc = (a: GObject.Object | null, b: GObject.Object | null) => number;
type UseModel = (tasks: Task[]) => Gio.ListModel;

const hooks: [string, UseModel][] = [
    ["useListModel", (tasks) => useListModel(tasks, { key: getName })],
    ["useTreeListModel", (tasks) => useTreeListModel(tasks, { key: getName, getChildren: getNoChildren })],
    [
        "useFlattenListModel",
        (tasks) => useFlattenListModel(toProjects(tasks), { key: getName, getItems: getTasks, itemKey: getName }),
    ],
];

const tasks = [
    { name: "a", size: 1 },
    { name: "b", size: 2 },
    { name: "c", size: 3 },
];

const grown = [{ name: "a", size: 9 }, ...tasks.slice(1)];

const getName = ({ name }: { name: string }): string => name;
const getTasks = ({ tasks }: Project): Task[] => tasks;
const getNoChildren = (): null => null;

const toProjects = (tasks: Task[]): Project[] => [
    { name: "first", tasks: tasks.slice(0, 1) },
    { name: "second", tasks: tasks.slice(1) },
];

const isTask = (value: unknown): value is Task => typeof value === "object" && value !== null && "size" in value;

const getTask = (object: GObject.Object | null): Task => {
    const item = object instanceof Gtk.TreeListRow ? object.getItem() : object;

    if (!(item instanceof ItemObject) || !isTask(item.value)) {
        throw new TypeError("Expected the model to hold a task");
    }

    return item.value;
};

const getNames = (model: Gio.ListModel | null): string[] =>
    Array.from({ length: model?.getNItems() ?? 0 }, (_, position) => getTask(model?.getItem(position) ?? null).name);

const getSize = ({ size }: Task): number => size;

const getSizes = (model: Gio.ListModel | null): number[] =>
    Array.from({ length: model?.getNItems() ?? 0 }, (_, position) => getTask(model?.getItem(position) ?? null).size);

const bySize: SortFunc = (a, b) => getTask(a).size - getTask(b).size;
const bySizeDown: SortFunc = (a, b) => getTask(b).size - getTask(a).size;
const isLarge = (object: GObject.Object): boolean => getTask(object).size > 1;

describe.each(hooks)("a model from %s", (_name, useModel) => {
    const Sorted = ({
        items,
        sort,
        ref,
    }: {
        items: Task[];
        sort: SortFunc;
        ref: RefObject<Gtk.SortListModel | null>;
    }) =>
        createPortal(
            <GtkSortListModel ref={ref} model={useModel(items)} sorter={<GtkCustomSorter sortFunc={sort} />} />,
            rootElement,
        );

    const Filtered = ({ items, ref }: { items: Task[]; ref: RefObject<Gtk.FilterListModel | null> }) =>
        createPortal(
            <GtkFilterListModel ref={ref} model={useModel(items)} filter={<GtkCustomFilter filterFunc={isLarge} />} />,
            rootElement,
        );

    it("lets a sort model around it place an item whose value changed under the same key", async () => {
        const ref = createRef<Gtk.SortListModel>();
        const { rerender } = await render(<Sorted ref={ref} items={tasks} sort={bySize} />);
        expect(getNames(ref.current)).toEqual(["a", "b", "c"]);
        await rerender(<Sorted ref={ref} items={grown} sort={bySize} />);
        expect(getNames(ref.current)).toEqual(["b", "c", "a"]);
    });

    it("lets a sort model around it use the new values with a sort function of the same render", async () => {
        const ref = createRef<Gtk.SortListModel>();
        const { rerender } = await render(<Sorted ref={ref} items={tasks} sort={bySize} />);
        await rerender(<Sorted ref={ref} items={grown} sort={bySizeDown} />);
        expect(getNames(ref.current)).toEqual(["a", "c", "b"]);
    });

    it("keeps a sort model around it in order when values change far apart while items join, leave and move", async () => {
        const ref = createRef<Gtk.SortListModel>();

        const before = Array.from({ length: 600 }, (_, index) => ({
            name: String(index),
            size: (index * 7919) % 10_007,
        }));

        const changed = before
            .filter((_, index) => index % 11 !== 3)
            .map((task, index) => (index % 7 === 2 ? { ...task, size: (task.size * 31 + 17) % 10_007 } : task));

        const moved = [...changed.slice(400), ...changed.slice(0, 400)];

        const after = moved.flatMap((task, index) =>
            index % 50 === 0 ? [{ name: `new ${String(index)}`, size: (index * 101) % 10_007 }, task] : [task],
        );

        const { rerender } = await render(<Sorted ref={ref} items={before} sort={bySize} />);
        await rerender(<Sorted ref={ref} items={changed} sort={bySize} />);
        expect(getSizes(ref.current)).toEqual(changed.map(getSize).toSorted((a, b) => a - b));
        await rerender(<Sorted ref={ref} items={after} sort={bySize} />);
        expect(getSizes(ref.current)).toEqual(after.map(getSize).toSorted((a, b) => a - b));
        await rerender(<Sorted ref={ref} items={before} sort={bySize} />);
        expect(getSizes(ref.current)).toEqual(before.map(getSize).toSorted((a, b) => a - b));
    });

    it("takes items rebuilt with the same data without announcing them", async () => {
        const ref = createRef<Gtk.SortListModel>();
        const { rerender } = await render(<Sorted ref={ref} items={tasks} sort={bySize} />);
        const changes: number[][] = [];

        ref.current?.getModel()?.connect("items-changed", (...change) => {
            changes.push(change.slice(0, 3).map(Number));
        });

        const rebuilt = tasks.map((task) => ({ ...task }));
        await rerender(<Sorted ref={ref} items={rebuilt} sort={bySize} />);
        expect(changes).toEqual([]);
        expect(getTask(ref.current?.getItem(0) ?? null)).toBe(rebuilt[0]);
    });

    it("lets a filter model around it test an item whose value changed under the same key", async () => {
        const ref = createRef<Gtk.FilterListModel>();
        const { rerender } = await render(<Filtered ref={ref} items={tasks} />);
        expect(getNames(ref.current)).toEqual(["b", "c"]);
        await rerender(<Filtered ref={ref} items={grown} />);
        expect(getNames(ref.current)).toEqual(["a", "b", "c"]);
    });

    it("keeps the scroll position, selection and state of rows whose values change", async () => {
        const many = Array.from({ length: 1000 }, (_, size) => ({ name: `task ${String(size)}`, size }));
        const viewRef = createRef<Gtk.ListView>();
        const selectionRef = createRef<Gtk.SingleSelection>();
        const mounts: string[] = [];

        const Cell = ({ task }: { task: Task }): ReactNode => {
            const { name } = task;

            useEffect(() => {
                mounts.push(name);
            }, [name]);

            return <GtkLabel label={`${name}: ${String(task.size)}`} />;
        };

        const renderCell = ({ item }: ItemFactoryRenderArgs<Task>): ReactNode => <Cell task={item} />;

        const List = ({ items }: { items: Task[] }): ReactNode => {
            const [factory, cells] = useItemFactory(renderCell);

            return (
                <GtkScrolledWindow minContentHeight={400} maxContentHeight={400}>
                    <GtkListView
                        ref={viewRef}
                        model={<GtkSingleSelection ref={selectionRef} model={useModel(items)} />}
                        factory={factory}
                    />
                    {cells}
                </GtkScrolledWindow>
            );
        };

        const { rerender } = await render(<List items={many} />);
        const view = viewRef.current;

        if (view === null) {
            throw new TypeError("Expected the view to be mounted");
        }

        await act(() => {
            view.scrollTo(500, Gtk.ListScrollFlags.SELECT, null);
        });

        await frames(view, 3);
        const place = view.getVadjustment()?.getValue();
        mounts.length = 0;
        await rerender(<List items={many.map(({ name, size }) => ({ name, size: size + 1000 }))} />);
        await frames(view, 3);
        expect(place).toBeGreaterThan(0);
        expect(view.getVadjustment()?.getValue()).toBe(place);
        expect(selectionRef.current?.getSelected()).toBe(500);
        expect(getTask(selectionRef.current?.getSelectedItem() ?? null)).toEqual({ name: "task 500", size: 1500 });
        expect(mounts).toEqual([]);
    });
});

it("takes new values in a collapsed branch without announcing rows it does not show", async () => {
    type Folder = { name: string; size: number; files?: Folder[] };
    const ref: { model: Gtk.TreeListModel | null } = { model: null };

    const Folders = ({ folders }: { folders: Folder[] }): ReactNode => {
        const model = useTreeListModel(folders, { key: getName, getChildren: ({ files }) => files ?? null });

        useEffect(() => {
            ref.model = model;
        }, [model]);

        return null;
    };

    const foldersWith = (size: number): Folder[] => [
        { name: "closed", size: 0, files: [{ name: "file", size }] },
        { name: "last", size: 0 },
    ];

    const { rerender } = await render(<Folders folders={foldersWith(1)} />);
    const branch = ref.model?.getRow(0) ?? null;
    branch?.setExpanded(true);
    expect(getNames(ref.model)).toEqual(["closed", "file", "last"]);
    branch?.setExpanded(false);
    const changes: number[][] = [];

    ref.model?.connect("items-changed", (...change) => {
        changes.push(change.slice(0, 3).map(Number));
    });

    await rerender(<Folders folders={foldersWith(2)} />);
    expect(changes).toEqual([[0, 1, 1]]);
    branch?.setExpanded(true);
    expect(getTask(ref.model?.getItem(1) ?? null).size).toBe(2);
});
