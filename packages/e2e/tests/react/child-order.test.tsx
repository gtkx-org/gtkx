import type { ReactElement, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwTabPage, AdwTabView } from "@gtkx/jsx/adw";
import { GtkColumnView, GtkColumnViewColumn, GtkLabel, GtkNotebook, GtkNotebookPage } from "@gtkx/jsx/gtk";
import { act, render } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

type Container = {
    order: () => string[];
    dragLastToFront: () => void;
    onMove: (handler: () => void) => void;
};

type ContainerCase = {
    name: string;
    build: () => [element: (ids: string[], onReordered?: () => void) => ReactElement, container: Container];
};

const FIRST_ORDER = ["name", "size", "type", "modified"];
const DRAGGED_ORDER = ["modified", "name", "size", "type"];

const columnView: ContainerCase = {
    name: "GtkColumnView",
    build: () => {
        const ref = createRef<Gtk.ColumnView>();

        const columns = () => {
            const model = mounted(ref).getColumns();

            return Array.from(
                { length: model.getNItems() },
                (_, index) => model.getItem(index) as Gtk.ColumnViewColumn,
            );
        };

        return [
            (ids) => (
                <GtkColumnView ref={ref}>
                    {ids.map((id) => (
                        <GtkColumnViewColumn key={id} id={id} title={id} />
                    ))}
                </GtkColumnView>
            ),
            {
                order: () => columns().map((column) => column.getId() ?? ""),
                dragLastToFront: () => {
                    mounted(ref).insertColumn(0, columns().at(-1) as Gtk.ColumnViewColumn);
                },
                onMove: (handler) => {
                    mounted(ref).getColumns().connect("items-changed", handler);
                },
            },
        ];
    },
};

const notebook: ContainerCase = {
    name: "GtkNotebook",
    build: () => {
        const ref = createRef<Gtk.Notebook>();

        const pages = () =>
            Array.from({ length: mounted(ref).getNPages() }, (_, index) => mounted(ref).getNthPage(index) as Gtk.Label);

        return [
            (ids, onReordered) => (
                <GtkNotebook ref={ref} onPageReordered={onReordered}>
                    {ids.map((id) => (
                        <GtkNotebookPage key={id} tabLabel={id}>
                            <GtkLabel label={id} />
                        </GtkNotebookPage>
                    ))}
                </GtkNotebook>
            ),
            {
                order: () => pages().map((page) => page.getLabel()),
                dragLastToFront: () => {
                    mounted(ref).reorderChild(pages().at(-1) as Gtk.Label, 0);
                },
                onMove: (handler) => {
                    mounted(ref).connect("page-reordered", handler);
                },
            },
        ];
    },
};

const tabView: ContainerCase = {
    name: "AdwTabView",
    build: () => {
        const ref = createRef<Adw.TabView>();

        const pages = () =>
            Array.from({ length: mounted(ref).getNPages() }, (_, index) => mounted(ref).getNthPage(index));

        return [
            (ids, onReordered) => (
                <AdwTabView ref={ref} onPageReordered={onReordered}>
                    {ids.map((id) => (
                        <AdwTabPage key={id} title={id}>
                            <GtkLabel label={id} />
                        </AdwTabPage>
                    ))}
                </AdwTabView>
            ),
            {
                order: () => pages().map((page) => page.getTitle()),
                dragLastToFront: () => {
                    mounted(ref).reorderPage(pages().at(-1) as Adw.TabPage, 0);
                },
                onMove: (handler) => {
                    mounted(ref).connect("page-reordered", handler);
                },
            },
        ];
    },
};

const mounted = <T,>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("The element is not mounted");
    }

    return ref.current;
};

describe.each([columnView, notebook, tabView])("the children of $name that the user can move", ({ build }) => {
    it("stay in place when the app renders the order they have", async () => {
        const onReordered = vi.fn();
        const onMove = vi.fn();
        const [element, container] = build();
        const { rerender } = await render(element(FIRST_ORDER, onReordered));
        await act(container.dragLastToFront);
        onReordered.mockClear();
        container.onMove(onMove);
        await rerender(element(DRAGGED_ORDER, onReordered));
        expect(container.order()).toEqual(DRAGGED_ORDER);
        expect(onMove).not.toHaveBeenCalled();
        expect(onReordered).not.toHaveBeenCalled();
    });

    it("take the rendered order when children move, come and go in one render", async () => {
        const [element, container] = build();
        const { rerender } = await render(element(FIRST_ORDER));
        await act(container.dragLastToFront);
        const next = ["type", "owner", "modified", "name", "path"];
        await rerender(element(next));
        expect(container.order()).toEqual(next);
        await rerender(element(FIRST_ORDER));
        expect(container.order()).toEqual(FIRST_ORDER);
    });

    it("keep the order the user gave them when a child is added after them", async () => {
        const [element, container] = build();
        const { rerender } = await render(element(FIRST_ORDER));
        await act(container.dragLastToFront);
        await rerender(element([...FIRST_ORDER, "owner"]));
        expect(container.order()).toEqual([...DRAGGED_ORDER, "owner"]);
    });
});
