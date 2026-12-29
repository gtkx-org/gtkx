import * as Gtk from "@gtkx/gi/gtk";
import { regrabFocus } from "@gtkx/react/internal";

type ListFocus = {
    focus: Gtk.Widget;
    lists: Gtk.ListBase[];
};

let isKeepingFocus = false;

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

function findFocusedRow(view: Gtk.Widget): Gtk.Widget | null {
    let list: Gtk.Widget = view;
    let row = view.getFocusChild();

    while (row !== null && !(list instanceof Gtk.ListBase)) {
        list = row;
        row = row.getFocusChild();
    }

    return row instanceof Gtk.Popover ? null : row;
}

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

function leaveUnfocusableRows(): void {
    for (const toplevel of Gtk.Window.listToplevels()) {
        const focus = toplevel.getRoot()?.getFocus() ?? null;

        if (focus?.getParent() instanceof Gtk.ListBase && !focus.getFocusable()) {
            focus.grabFocus();
        }
    }
}

export { findFocusedRow, isKeepingListFocus, keepingListFocus, leaveUnfocusableRows };
