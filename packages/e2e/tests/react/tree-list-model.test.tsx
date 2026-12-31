import type * as GObject from "@gtkx/gi/gobject";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkNoSelection, GtkSliceListModel, GtkStringList, GtkTreeListModel } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { describe, expect, it } from "vitest";

const folders: Record<string, string[]> = { Documents: ["Letters", "Taxes"], Letters: ["2026"], Pictures: ["Trips"] };

const nameFor = (item: GObject.Object | null): string =>
    item instanceof Gtk.StringObject ? (item.getString() ?? "") : "";

const getItem = (item: GObject.Object | null): GObject.Object | null =>
    item instanceof Gtk.TreeListRow ? item.getItem() : item;

const getNames = (model: Gio.ListModel | null): string[] =>
    Array.from({ length: model?.getNItems() ?? 0 }, (_, position) =>
        nameFor(getItem(model?.getItem(position) ?? null)),
    );

const childrenIn = (tree: Record<string, string[]>) => (item: GObject.Object) => {
    const names = tree[nameFor(item)];

    return names === undefined ? null : Gtk.StringList.new(names);
};

const atRoot = (element: ReactNode): ReactNode => createPortal(element, rootElement);

describe("GtkTreeListModel", () => {
    it("lists the rows of its model and the children of an expanded row", async () => {
        const tree = createRef<Gtk.TreeListModel>();
        const roots = Gtk.StringList.new(["Documents", "Pictures"]);
        await render(atRoot(<GtkTreeListModel ref={tree} model={roots} createFunc={childrenIn(folders)} />));
        expect(tree.current?.getModel()).toBe(roots);
        expect(getNames(tree.current)).toEqual(["Documents", "Pictures"]);
        tree.current?.getRow(0)?.setExpanded(true);
        expect(getNames(tree.current)).toEqual(["Documents", "Letters", "Taxes", "Pictures"]);
        roots.append("Music");
        expect(getNames(tree.current)).toEqual(["Documents", "Letters", "Taxes", "Pictures", "Music"]);
    });

    it("expands every row from the start with autoexpand", async () => {
        const selection = createRef<Gtk.NoSelection>();

        await render(
            atRoot(
                <GtkNoSelection
                    ref={selection}
                    model={
                        <GtkTreeListModel
                            autoexpand
                            model={Gtk.StringList.new(["Documents", "Pictures"])}
                            createFunc={childrenIn(folders)}
                        />
                    }
                />,
            ),
        );

        expect(getNames(selection.current)).toEqual(["Documents", "Letters", "2026", "Taxes", "Pictures", "Trips"]);
    });

    it("lists the items themselves with passthrough", async () => {
        const tree = createRef<Gtk.TreeListModel>();
        const roots = Gtk.StringList.new(["Documents"]);
        await render(atRoot(<GtkTreeListModel ref={tree} passthrough model={roots} />));
        expect(tree.current?.getItem(0)).toBe(roots.getItem(0));
    });

    it("lists rows without children when it has no createFunc", async () => {
        const tree = createRef<Gtk.TreeListModel>();
        await render(atRoot(<GtkTreeListModel ref={tree} autoexpand model={Gtk.StringList.new(["Documents"])} />));
        expect(getNames(tree.current)).toEqual(["Documents"]);
        expect(tree.current?.getRow(0)?.isExpandable()).toBe(false);
    });

    it("lists nothing without a model", async () => {
        const tree = createRef<Gtk.TreeListModel>();
        await render(atRoot(<GtkTreeListModel ref={tree} model={null} createFunc={childrenIn(folders)} />));
        expect(tree.current?.getNItems()).toBe(0);
    });

    it("keeps its expanded rows while the element of its model changes", async () => {
        const tree = createRef<Gtk.TreeListModel>();
        const roots = Gtk.StringList.new(["Documents", "Pictures"]);

        const firstRoots = (size: number) =>
            atRoot(
                <GtkTreeListModel
                    ref={tree}
                    model={<GtkSliceListModel model={roots} size={size} />}
                    createFunc={childrenIn(folders)}
                />,
            );

        const { rerender } = await render(firstRoots(1));
        const model = tree.current;
        model?.getRow(0)?.setExpanded(true);
        await rerender(firstRoots(2));
        expect(tree.current).toBe(model);
        expect(getNames(model)).toEqual(["Documents", "Letters", "Taxes", "Pictures"]);
    });

    it("lists the children that the createFunc of the last render returns", async () => {
        const tree = createRef<Gtk.TreeListModel>();
        const roots = Gtk.StringList.new(["Documents", "Pictures"]);

        const withFolders = (tracked: Record<string, string[]>) =>
            atRoot(<GtkTreeListModel ref={tree} model={roots} createFunc={childrenIn(tracked)} />);

        const { rerender } = await render(withFolders(folders));
        const model = tree.current;
        model?.getRow(0)?.setExpanded(true);
        await rerender(withFolders({ Pictures: ["Portraits"] }));
        expect(tree.current).toBe(model);
        model?.getRow(3)?.setExpanded(true);
        expect(getNames(model)).toEqual(["Documents", "Letters", "Taxes", "Pictures", "Portraits"]);
    });

    it("builds the tree of another model with the createFunc given along with it", async () => {
        const selection = createRef<Gtk.NoSelection>();

        const treeOver = (root: string, children: string[]) =>
            atRoot(
                <GtkNoSelection
                    ref={selection}
                    model={
                        <GtkTreeListModel
                            autoexpand
                            model={Gtk.StringList.new([root])}
                            createFunc={childrenIn({ [root]: children })}
                        />
                    }
                />,
            );

        const { rerender } = await render(treeOver("Documents", ["Letters"]));
        expect(getNames(selection.current)).toEqual(["Documents", "Letters"]);
        await rerender(treeOver("Music", ["Jazz"]));
        expect(getNames(selection.current)).toEqual(["Music", "Jazz"]);
    });

    it("builds the tree of another model element", async () => {
        const tree = createRef<Gtk.TreeListModel>();

        const treeOver = (disk: string, strings: string[]) =>
            atRoot(<GtkTreeListModel ref={tree} model={<GtkStringList key={disk} strings={strings} />} />);

        const { rerender } = await render(treeOver("home", ["Documents"]));
        await rerender(treeOver("usb", ["Backups"]));
        expect(getNames(tree.current)).toEqual(["Backups"]);
        expect(tree.current?.getModel()).toBeInstanceOf(Gio.ListModel);
    });
});
