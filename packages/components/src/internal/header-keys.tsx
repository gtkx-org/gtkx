import type * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkCallbackAction, GtkShortcut, GtkShortcutController, GtkShortcutTrigger } from "@gtkx/jsx/gtk";
import { useSignal } from "@gtkx/react";
import { useRootWindow } from "@gtkx/react/internal";
import { type ReactNode, useLayoutEffect } from "react";
import { findRowPosition } from "../item-factory.js";
import { getColumns } from "./columns.js";
import { findList } from "./first-header.js";
import { findFocusedRow } from "./list-focus.js";
import { getShownArea, MENU_KEYS } from "./view-menu.js";

type ColumnTitle = { title: Gtk.Widget; column: Gtk.ColumnViewColumn };
type HasMenu = (id: string | null) => id is string;

type HeaderKeysProps = {
    view: Gtk.ColumnView;
    hasMenu: HasMenu;
    onOpenMenu: (id: string, title: Gtk.Widget, place: Gdk.Rectangle) => void;
};

type KeyProps = { keys: string; onPressed: () => boolean };

const SORT_KEYS = "Return|ISO_Enter|KP_Enter|space|KP_Space";
const { ASCENDING, DESCENDING } = Gtk.SortType;
const { DOWN, TAB_FORWARD } = Gtk.DirectionType;

const getHeader = (view: Gtk.ColumnView): Gtk.Widget | null => view.getFirstChild();

function getTitles(view: Gtk.ColumnView): ColumnTitle[] {
    const titles = [...(getHeader(view)?.observeChildren() ?? [])];

    return getColumns(view).flatMap((column, index) => {
        const title = titles[index];

        return title instanceof Gtk.Widget ? [{ title, column }] : [];
    });
}

function findFocusedTitle(view: Gtk.ColumnView): ColumnTitle | null {
    const focused = getHeader(view)?.getFocusChild() ?? null;

    return getTitles(view).find(({ title }) => title === focused) ?? null;
}

function sortByFocusedTitle(view: Gtk.ColumnView): boolean {
    const column = findFocusedTitle(view)?.column;
    const sorter = view.getSorter();

    if (column === undefined || column.getSorter() === null || !(sorter instanceof Gtk.ColumnViewSorter)) {
        return false;
    }

    const isAscending = sorter.getPrimarySortColumn() === column && sorter.getPrimarySortOrder() === ASCENDING;
    view.sortByColumn(column, isAscending ? DESCENDING : ASCENDING);

    return true;
}

function focusRows(view: Gtk.ColumnView): boolean {
    const list = findList(view);

    if (list === null || (list.getModel()?.getNItems() ?? 0) === 0) {
        return false;
    }

    list.grabFocus();

    if (list.isFocus()) {
        view.scrollTo(0, null, Gtk.ListScrollFlags.FOCUS, null);
    }

    return true;
}

function isOnFirstRow(view: Gtk.ColumnView): boolean {
    const row = findFocusedRow(view);
    const focus = view.getRoot()?.getFocus() ?? null;

    return row !== null && (focus === row || focus === row.getFocusChild()) && findRowPosition(row) === 0;
}

function releaseHiddenTitles(view: Gtk.ColumnView): void {
    for (const { title, column } of getTitles(view)) {
        if (!column.getVisible()) {
            title.setFocusable(false);
        }
    }
}

function openHeader(view: Gtk.ColumnView, hasMenu: HasMenu): void {
    const header = getHeader(view);
    header?.setFocusable(false);
    header?.setCanFocus(true);

    for (const { title, column } of getTitles(view)) {
        title.setFocusable(column.getVisible() && (column.getSorter() !== null || hasMenu(column.getId())));
    }
}

function settleHeader(view: Gtk.ColumnView): void {
    const header = getHeader(view);
    header?.setCanFocus(header.getFocusChild() !== null);
}

function closeHeader(view: Gtk.ColumnView): void {
    getHeader(view)?.setCanFocus(false);
    view.grabFocus();
}

function focusTitle(view: Gtk.ColumnView, title: Gtk.Widget): void {
    const header = getHeader(view);
    header?.setCanFocus(true);

    if (!title.grabFocus() && header?.grabFocus() !== true) {
        closeHeader(view);
    }
}

function enterHeader(view: Gtk.ColumnView, hasMenu: HasMenu): boolean {
    if (!isOnFirstRow(view)) {
        return false;
    }

    openHeader(view, hasMenu);
    const hasEntered = getHeader(view)?.grabFocus() ?? false;
    settleHeader(view);

    return hasEntered;
}

function leaveHeader(view: Gtk.ColumnView, direction: Gtk.DirectionType): boolean {
    if (findFocusedTitle(view) === null) {
        return false;
    }

    return getHeader(view)?.childFocus(direction) === true || focusRows(view);
}

const Key = ({ keys, onPressed }: KeyProps): ReactNode => (
    <GtkShortcut
        trigger={<GtkShortcutTrigger accelerator={keys} />}
        action={<GtkCallbackAction callback={onPressed} />}
    />
);

function HeaderKeys({ view, hasMenu, onOpenMenu }: HeaderKeysProps): ReactNode {
    const root = useRootWindow(view);

    const openMenu = (): boolean => {
        const focused = findFocusedTitle(view);
        const id = focused?.column.getId() ?? null;

        if (focused === null || !hasMenu(id)) {
            return false;
        }

        onOpenMenu(id, focused.title, getShownArea(view, focused.title));

        return true;
    };

    useLayoutEffect(() => {
        releaseHiddenTitles(view);
    });

    useSignal(root, "move-focus", () => openHeader(view, hasMenu));
    useSignal(root, "move-focus", () => settleHeader(view), { isAfter: true });
    useSignal(root, "notify::focus-widget", () => settleHeader(view));

    return (
        <>
            <GtkShortcutController>
                <Key keys={MENU_KEYS} onPressed={openMenu} />
                <Key keys="Tab|KP_Tab" onPressed={() => leaveHeader(view, TAB_FORWARD)} />
                <Key keys="Down|KP_Down" onPressed={() => leaveHeader(view, DOWN)} />
            </GtkShortcutController>
            <GtkShortcutController propagationPhase={Gtk.PropagationPhase.CAPTURE}>
                <Key keys={SORT_KEYS} onPressed={() => sortByFocusedTitle(view)} />
                <Key keys="Up|KP_Up" onPressed={() => enterHeader(view, hasMenu)} />
            </GtkShortcutController>
        </>
    );
}

export { closeHeader, findFocusedTitle, focusTitle, getHeader, getTitles, HeaderKeys, type HasMenu };
