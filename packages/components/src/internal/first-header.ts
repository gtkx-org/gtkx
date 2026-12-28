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

function findList(widget: SectionedWidget): Gtk.ListView | null {
    if (widget instanceof Gtk.ListView) {
        return widget;
    }

    const parent = widget instanceof Gtk.ColumnView ? widget : findInside(widget, Gtk.Popover);

    return parent === null ? null : findInside(parent, Gtk.ListView);
}

const isSectionHeader = (widget: Gtk.Widget): boolean => widget.getCssName() === "header";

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
