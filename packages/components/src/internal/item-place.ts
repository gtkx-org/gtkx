import * as Gtk from "@gtkx/gi/gtk";
import type { ItemView } from "./item-view.js";
import { findRowPosition, findSectionStart } from "../item-factory.js";
import { findList } from "./first-header.js";
import { findRowPlace, isCountedFromRight, isMirrored, type RowPlace } from "./scrolling.js";

type Viewport = {
    list: Gtk.ListBase;
    orientation: Gtk.Orientation;
    adjustment: Gtk.Adjustment;
};

type Span = Pick<RowPlace, "start" | "end">;
type Neighbor = { position: number; edge: number };

function findViewport(view: ItemView): Viewport | null {
    const list = view instanceof Gtk.ColumnView ? findList(view) : view;
    const orientation = list?.getOrientation() ?? Gtk.Orientation.VERTICAL;
    const isVertical = orientation === Gtk.Orientation.VERTICAL;
    const adjustment = isVertical ? view.getVadjustment() : view.getHadjustment();

    return list === null || adjustment === null ? null : { list, orientation, adjustment };
}

const isCountedFromEnd = ({ list, orientation }: Viewport): boolean =>
    isMirrored(list, orientation) && !isCountedFromRight();

function scrollBy(viewport: Viewport, distance: number): boolean {
    const { adjustment } = viewport;
    const value = adjustment.getValue();
    adjustment.setValue(value + (isCountedFromEnd(viewport) ? -distance : distance));

    return adjustment.getValue() !== value;
}

function findItemPlace({ list, orientation }: Viewport, position: number): RowPlace | null {
    for (let row = list.getFirstChild(); row !== null; row = row.getNextSibling()) {
        if (findRowPosition(row) === position) {
            return findRowPlace(row, list, orientation);
        }
    }

    return null;
}

function estimateItemPlace(viewport: Viewport, count: number, position: number): Span {
    const { list, orientation, adjustment } = viewport;
    const value = adjustment.getValue();
    const upper = adjustment.getUpper();
    const top = isCountedFromEnd(viewport) ? value + adjustment.getPageSize() - upper : -value;
    let before: Neighbor = { position: -1, edge: top };
    let after: Neighbor = { position: count, edge: top + upper };

    for (let row = list.getFirstChild(); row !== null; row = row.getNextSibling()) {
        const place = findRowPlace(row, list, orientation);
        const shown = place === null ? null : findRowPosition(row);

        if (place === null || shown === null) {
            continue;
        }

        if (shown > position) {
            after = { position: shown, edge: place.start };
            break;
        }

        before = { position: shown, edge: place.end };
    }

    const size = (after.edge - before.edge) / (after.position - before.position - 1);
    const start = before.edge + size * (position - before.position - 1);

    return { start, end: start + size };
}

function findHeader(list: Gtk.ListBase, position: number): Gtk.Widget | null {
    for (let child = list.getFirstChild(); child !== null; child = child.getNextSibling()) {
        if (findSectionStart(child) === position) {
            return child;
        }
    }

    return null;
}

function getStartWithHeader({ list, orientation }: Viewport, position: number, { start }: Span): number {
    const header = findHeader(list, position);

    if (header === null) {
        return start;
    }

    const place = findRowPlace(header, list, orientation);
    const across = orientation === Gtk.Orientation.VERTICAL ? list.getWidth() : list.getHeight();

    return place === null ? start - header.measure(orientation, across)[0] : place.start;
}

export { estimateItemPlace, findItemPlace, findViewport, getStartWithHeader, scrollBy, type Span, type Viewport };
