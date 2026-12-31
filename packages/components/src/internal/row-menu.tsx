import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkCallbackAction,
    GtkGestureClick,
    GtkGestureLongPress,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
} from "@gtkx/jsx/gtk";
import { useState } from "react";
import type { RowMenuProps } from "../types.js";
import type { ItemView } from "./item-view.js";
import { findRowPosition } from "../item-factory.js";
import { type CollectionState, idAt } from "./collection.js";
import { findList } from "./first-header.js";
import { afterLayout } from "./layout.js";
import { findFocusedRow } from "./list-focus.js";
import { scrollToPosition } from "./scrolling.js";
import { findChildAt, getPointArea, ViewMenu } from "./view-menu.js";

type ViewRowMenuProps = RowMenuProps & {
    view: ItemView | null;
    state: CollectionState;
};

type MenuOpenerProps = Omit<ViewRowMenuProps, "view"> & { view: ItemView };
type OpenMenu = (row: Gtk.Widget, area: Gdk.Rectangle) => boolean;

const MENU_KEYS = "Menu|<Shift>F10";

const getList = (view: ItemView): Gtk.ListBase | null => (view instanceof Gtk.ColumnView ? findList(view) : view);

function getShownArea(view: ItemView, row: Gtk.Widget): Gdk.Rectangle {
    const [, bounds] = row.computeBounds(view);

    const area = new Gdk.Rectangle({
        x: Math.round(bounds.getX()),
        y: Math.round(bounds.getY()),
        width: Math.round(bounds.getWidth()),
        height: Math.round(bounds.getHeight()),
    });

    const [, shown] = area.intersect(new Gdk.Rectangle({ width: view.getWidth(), height: view.getHeight() }));

    return shown;
}

function openAtFocus(view: ItemView, open: OpenMenu): boolean {
    const row = findFocusedRow(view);
    const position = row === null ? null : findRowPosition(row);

    if (row === null || position === null) {
        return false;
    }

    scrollToPosition(view, position, getList(view)?.getOrientation());

    afterLayout(view, () => {
        open(row, getShownArea(view, row));
    });

    return true;
}

function MenuOpener({ view, state, rowMenu, rowMenuCustomChildren, onSetupRowMenu }: MenuOpenerProps): ReactNode {
    const [place, setPlace] = useState<Gdk.Rectangle | null>(null);

    const open: OpenMenu = (row, area) => {
        const position = findRowPosition(row);
        const id = position === null ? null : idAt(state, position);

        if (id === null) {
            return false;
        }

        onSetupRowMenu?.(id);
        setPlace(area);

        return true;
    };

    const openAtPointer = (x: number, y: number, gesture: Gtk.Gesture): void => {
        const row = findChildAt(view, getList(view), x, y);

        if (row !== null && open(row, getPointArea(x, y))) {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
        }
    };

    return (
        <>
            <GtkGestureClick
                button={Gdk.BUTTON_SECONDARY}
                onPressed={(_count, x, y, gesture) => openAtPointer(x, y, gesture)}
            />
            <GtkGestureLongPress touchOnly onPressed={openAtPointer} />
            <GtkShortcutController>
                <GtkShortcut
                    trigger={<GtkShortcutTrigger accelerator={MENU_KEYS} />}
                    action={<GtkCallbackAction callback={() => openAtFocus(view, open)} />}
                />
            </GtkShortcutController>
            <ViewMenu
                view={view}
                menuModel={rowMenu}
                customChildren={rowMenuCustomChildren}
                place={place}
                onClosed={() => setPlace(null)}
            />
        </>
    );
}

function RowMenu({ view, rowMenu, ...menu }: ViewRowMenuProps): ReactNode {
    return view === null || rowMenu == null ? null : <MenuOpener {...menu} view={view} rowMenu={rowMenu} />;
}

export { RowMenu };
