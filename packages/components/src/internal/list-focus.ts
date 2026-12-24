import * as Gtk from "@gtkx/gi/gtk";
import { regrabFocus } from "@gtkx/react/internal";

type ListFocus = {
    focus: Gtk.Widget;
    /** The list views that hold the focus, innermost first. */
    lists: Gtk.ListBase[];
};

let isKeepingFocus = false;

/** Whether the focus is moving off a removed row in {@link keepingListFocus}, rather than by the user or the app. */
const isKeepingListFocus = (): boolean => isKeepingFocus;

function findListFocus(toplevel: Gtk.Widget): ListFocus | null {
    const focus = toplevel.getRoot()?.getFocus() ?? null;
    const lists: Gtk.ListBase[] = [];

    for (let widget = focus; widget !== null; widget = widget.getParent()) {
        if (widget instanceof Gtk.ListBase) {
            lists.push(widget);
        }
    }

    return focus === null || lists.length === 0 ? null : { focus, lists };
}

/**
 * Finds the row that holds the focus in a view: the child of the list widget, the view itself or the list inside a
 * column view, that the focus is in. A popover of the view that holds the focus, such as the menu of its rows, is none.
 */
function findFocusedRow(view: Gtk.Widget): Gtk.Widget | null {
    let list: Gtk.Widget = view;
    let row = view.getFocusChild();

    while (row !== null && !(list instanceof Gtk.ListBase)) {
        list = row;
        row = row.getFocusChild();
    }

    return row instanceof Gtk.Popover ? null : row;
}

/**
 * Runs `change`, which changes models that list views show, and moves the keyboard focus that a removed row held to
 * the row that takes its place, such as the item that replaced it. A focused widget that went to another row, with the
 * content of its cell, takes the focus back: GTK moves the focus off a widget that left the window even for a moment.
 * A list view that holds the focus itself keeps it, since grabbing it would focus and scroll to a row. `restoreRows`
 * runs when the change took the focused widget out of its window, and may bring its row back.
 *
 * TODO: GTK 4.22 moves the focus out of a removed row only once the frame is painted, forward from the window
 * (`maybe_unset_focus_and_default()` in `gtk/gtkwindow.c`), so the list view takes it at its first row and scrolls
 * there. Focusing the list view before then focuses the row at the position GTK keeps for the focus, without
 * scrolling, and cancels the move. Remove once a GTK release keeps the focus at the removed row's position and GTKX
 * requires it.
 * https://github.com/gtkx-org/gtkx/issues/1845
 */
function keepingListFocus(change: () => void, restoreRows?: () => void): void {
    const focused = Gtk.Window.listToplevels()
        .map(findListFocus)
        .filter((entry) => entry !== null);
    change();

    if (focused.some(({ focus }) => focus.getRoot() === null)) {
        restoreRows?.();
    }

    isKeepingFocus = true;

    try {
        for (const { focus, lists } of focused) {
            if (focus.getRoot() === null) {
                lists.find((list) => list.getRoot() !== null)?.grabFocus();
            } else if (!(focus instanceof Gtk.ListBase)) {
                regrabFocus(focus);
            }
        }
    } finally {
        isKeepingFocus = false;
    }
}

/**
 * Moves the keyboard focus from a row that no longer takes it to what the row shows, such as its tree expander. GTK
 * focuses a row as soon as it creates it, as when End jumps to it, before the row shows anything else that could take
 * the focus.
 */
function leaveUnfocusableRows(): void {
    for (const toplevel of Gtk.Window.listToplevels()) {
        const focus = toplevel.getRoot()?.getFocus() ?? null;

        if (focus?.getParent() instanceof Gtk.ListBase && !focus.getFocusable()) {
            focus.grabFocus();
        }
    }
}

export { findFocusedRow, isKeepingListFocus, keepingListFocus, leaveUnfocusableRows };
