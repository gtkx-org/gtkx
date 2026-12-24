import type * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { type RefObject, useLayoutEffect, useRef } from "react";
import type { ListSection, ListSectionRenderer } from "../types.js";
import { afterLayout, whenMapped } from "./layout.js";

type SectionedWidget = Gtk.ListView | Gtk.ColumnView | Gtk.DropDown | Adw.ComboRow;

type HeaderProps = {
    sections?: readonly ListSection[] | undefined;
    renderHeader?: ListSectionRenderer<never> | null | undefined;
};

type EdgeFollower = { isFollowing: boolean };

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

const isSectionHeader = (widget: Gtk.Widget): boolean => widget.getCssName() === "header";

/**
 * Whether the list starts at its first row, with that row's section header just out of view above it. GTK leaves the
 * bounds of a header further away as they were.
 */
function isPastFirstHeader(list: Gtk.ListView): boolean {
    const header = list.getFirstChild();
    const row = header?.getNextSibling() ?? null;

    if (header === null || !isSectionHeader(header) || !header.getChildVisible() || row === null) {
        return false;
    }

    const [, headerBounds] = header.computeBounds(list);
    const [, rowBounds] = row.computeBounds(list);

    return headerBounds.getY() + headerBounds.getHeight() <= 0 && rowBounds.getY() >= 0;
}

/**
 * Starts a list at its first section header, unless it follows an edge of its items or shows other rows. A list at its
 * start may be anchored at any row in view, such as one the user clicked, and GTK keeps that row in place under the
 * headers that arrive above it, so the list is anchored at its first row before GTK lays them out.
 */
function showFirstHeader(widget: SectionedWidget | null, follower: EdgeFollower | undefined): void {
    const list = widget === null ? null : findList(widget);

    if (list === null) {
        return;
    }

    if (list.getVadjustment()?.getValue() === 0 && (list.getModel()?.getNItems() ?? 0) > 0) {
        list.scrollTo(0, Gtk.ListScrollFlags.NONE, null);
    }

    whenMapped(list, () => {
        afterLayout(list, () => {
            if (follower?.isFollowing !== true && isPastFirstHeader(list)) {
                list.getVadjustment()?.setValue(0);
            }
        });
    });
}

/**
 * Starts a view at its first section header once it has section headers to show: when sections fill it or replace its
 * items, and when `renderHeader` arrives after them. Call it before the hook that gives the view its rows, so that the
 * view is anchored at its first row while it still holds the rows it had.
 *
 * TODO: GTK anchors a list at its first row when the headers arrive after the list holds its model, scrolled past that
 * row's section header. Scrolling to the top once GTK has laid the list out starts it at the header, within the same
 * frame. Remove once a GTK release fixes the anchor and GTKX requires it.
 */
function useFirstHeader(
    widget: RefObject<SectionedWidget | null>,
    { sections, renderHeader }: HeaderProps,
    follower?: EdgeFollower,
): void {
    const hasHeaders = renderHeader != null && sections?.some(({ data }) => data.length > 0) === true;
    const hadHeaders = useRef(false);

    useLayoutEffect(() => {
        if (hasHeaders && !hadHeaders.current) {
            showFirstHeader(widget.current, follower);
        }

        hadHeaders.current = hasHeaders;
    }, [widget, follower, hasHeaders]);
}

export { findList, isPastFirstHeader, isSectionHeader, useFirstHeader };
