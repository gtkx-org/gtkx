import * as Gtk from "@gtkx/gi/gtk";
import { ancestorFor, ancestors } from "../traversal.js";
import { isColumnHeader } from "./native-click.js";
import { notebookTabFor } from "./notebook-tab-click.js";
import { tabViewTabFor } from "./tab-view-click.js";

type ItemOwner = { owner: Gtk.Widget; isReorderable: boolean };

const columnTitleFor = (widget: Gtk.Widget): Gtk.Widget | null =>
    [widget, ...ancestors(widget)].find(isColumnHeader) ?? null;

const itemOwnerFor = (widget: Gtk.Widget): ItemOwner | null => {
    const columnView = isColumnHeader(widget) ? ancestorFor(widget, Gtk.ColumnView) : null;

    if (columnView !== null) {
        return { owner: columnView, isReorderable: columnView.getReorderable() };
    }

    const view = tabViewTabFor(widget)?.view;

    if (view !== undefined) {
        return { owner: view, isReorderable: true };
    }

    const tab = notebookTabFor(widget);
    const child = tab?.notebook.getNthPage(tab.index) ?? null;

    return tab === null || child === null
        ? null
        : { owner: tab.notebook, isReorderable: tab.notebook.getTabReorderable(child) };
};

const findItemOwner = (widget: Gtk.Widget): ItemOwner | null => {
    for (const current of [widget, ...ancestors(widget)]) {
        const owner = itemOwnerFor(current);

        if (owner !== null) {
            return owner;
        }
    }

    return null;
};

const isReorder = (source: Gtk.Widget, target: Gtk.Widget): boolean => {
    const item = findItemOwner(source);

    return item !== null && item.isReorderable && item.owner === findItemOwner(target)?.owner;
};

const isReordering = (source: Gtk.Widget): boolean => columnTitleFor(source)?.hasCssClass("dnd") ?? true;

export { isReorder, isReordering };
