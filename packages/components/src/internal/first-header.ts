import type * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { afterLayout, whenMapped } from "./layout.js";

type SectionedWidget = Gtk.ListView | Gtk.ColumnView | Gtk.DropDown | Adw.ComboRow;

function findInside<T extends Gtk.Widget>(widget: Gtk.Widget, type: new () => T): T | null {
    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const found = child instanceof type ? child : findInside(child, type);

        if (found !== null) {
            return found;
        }
    }

    return null;
}

/**
 * Finds the list that shows the widget's rows: a list view itself, the list inside a column view, or the one in a
 * drop-down's popup, since a combo row also shows its selected item in a list.
 */
function findList(widget: SectionedWidget): Gtk.ListView | null {
    if (widget instanceof Gtk.ListView) {
        return widget;
    }

    const parent = widget instanceof Gtk.ColumnView ? widget : findInside(widget, Gtk.Popover);

    return parent === null ? null : findInside(parent, Gtk.ListView);
}

/**
 * Whether the list starts at its first row, with that row's section header just out of view above it. GTK leaves the
 * bounds of a header further away as they were.
 */
function isPastFirstHeader(list: Gtk.ListView): boolean {
    const header = list.getFirstChild();
    const row = header?.getNextSibling() ?? null;

    if (header?.getCssName() !== "header" || !header.getChildVisible() || row === null) {
        return false;
    }

    const [, headerBounds] = header.computeBounds(list);
    const [, rowBounds] = row.computeBounds(list);

    return headerBounds.getY() + headerBounds.getHeight() <= 0 && rowBounds.getY() >= 0;
}

/**
 * Starts a list at its first section header, unless it follows its end.
 *
 * TODO: GTK anchors a list whose model fills after the list holds it at the first row, scrolled past that row's
 * section header. Scrolling to the top once GTK has laid the list out starts it at the header, within the same frame.
 * Remove once a GTK release fixes the anchor and GTKX requires it.
 */
function showFirstHeader(widget: SectionedWidget | null, follower?: { isFollowing: boolean }): void {
    const list = widget === null ? null : findList(widget);

    if (list === null) {
        return;
    }

    whenMapped(list, () => {
        afterLayout(list, () => {
            if (follower?.isFollowing !== true && isPastFirstHeader(list)) {
                list.getVadjustment()?.setValue(0);
            }
        });
    });
}

export { findList, isPastFirstHeader, showFirstHeader };
