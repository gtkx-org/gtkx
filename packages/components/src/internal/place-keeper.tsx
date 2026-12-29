import * as Gtk from "@gtkx/gi/gtk";
import { Component, type ReactElement, type ReactNode } from "react";
import type { ItemView } from "./item-view.js";
import { findRowPosition } from "../item-factory.js";
import { afterLayout, whenMapped } from "./layout.js";
import { findFocusedRow } from "./list-focus.js";

type PlaceKeeperProps = {
    view: ItemView | null;
    selection: ReactElement;
};

type Place = {
    horizontal: number;
    vertical: number;
    focus: number | null;
};

function getPlace(view: ItemView): Place {
    const row = findFocusedRow(view);

    return {
        horizontal: view.getHadjustment()?.getValue() ?? 0,
        vertical: view.getVadjustment()?.getValue() ?? 0,
        focus: row === null ? null : findRowPosition(row),
    };
}

function focusRow(view: ItemView, position: number): void {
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

function restorePlace(view: ItemView, place: Place): void {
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

export { PlaceKeeper };
