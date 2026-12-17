import * as Gtk from "@gtkx/gi/gtk";
import { Component, type ReactElement, type ReactNode } from "react";
import { findRowPosition } from "../item-factory.js";
import { afterLayout, whenMapped } from "./layout.js";
import { findFocusedRow } from "./list-focus.js";

/** A view whose place a {@link PlaceKeeper} keeps. */
type PlacedView = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

type PlaceKeeperProps = {
    view: PlacedView | null;
    /** The element of the view's selection model, which the keeper renders. */
    selection: ReactElement;
};

/** Where a view shows its items: the values of its adjustments, and the position of the row that holds the focus. */
type Place = {
    horizontal: number;
    vertical: number;
    focus: number | null;
};

function getPlace(view: PlacedView): Place {
    const row = findFocusedRow(view);

    return {
        horizontal: view.getHadjustment()?.getValue() ?? 0,
        vertical: view.getVadjustment()?.getValue() ?? 0,
        focus: row === null ? null : findRowPosition(row),
    };
}

/**
 * Moves the focus to the row at the position, and GTK's own record of the focused row with it, without scrolling.
 * `scrollTo` moves the record, but from GTK 4.25 on moves the focus only while the window's focus is inside the view,
 * and the row the new model took away still holds it; focusing the view then focuses the recorded row.
 */
function focusRow(view: PlacedView, position: number): void {
    const scroll = new Gtk.ScrollInfo();
    scroll.setEnableHorizontal(false);
    scroll.setEnableVertical(false);

    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(position, null, Gtk.ListScrollFlags.FOCUS, scroll);
    } else {
        view.scrollTo(position, Gtk.ListScrollFlags.FOCUS, scroll);
    }

    view.grabFocus();
}

/**
 * Focuses the row again at once, before GTK moves the focus out of the row it took away, and scrolls back once GTK has
 * laid out the rows of the new model, within the same frame, so the view never shows its first rows. A hidden view
 * gets its place back when it is shown again.
 */
function restorePlace(view: PlacedView, place: Place): void {
    whenMapped(view, () => {
        if (place.focus !== null) {
            focusRow(view, place.focus);
        }

        afterLayout(view, () => {
            view.getHadjustment()?.setValue(place.horizontal);
            view.getVadjustment()?.setValue(place.vertical);
        });
    });
}

/**
 * Renders a view's selection model, and keeps the view's scroll position and the row that holds its focus when the
 * model is replaced by one of another class, as a change of `selectionMode` does. GTK starts a view over a new model at
 * its first row and forgets its focused row, so the keeper reads both before the commit that replaces the model and
 * restores them after it.
 */
class PlaceKeeper extends Component<PlaceKeeperProps> {
    override getSnapshotBeforeUpdate(previous: PlaceKeeperProps): Place | null {
        const { view, selection } = this.props;

        return view !== null && selection.type !== previous.selection.type ? getPlace(view) : null;
    }

    override componentDidUpdate(_previous: PlaceKeeperProps, _state: unknown, place: Place | null): void {
        const { view } = this.props;

        if (view !== null && place !== null) {
            restorePlace(view, place);
        }
    }

    override render(): ReactNode {
        return this.props.selection;
    }
}

export { PlaceKeeper, type PlacedView };
