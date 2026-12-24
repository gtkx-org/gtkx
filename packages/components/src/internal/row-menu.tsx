import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkCallbackAction,
    GtkGestureClick,
    GtkGestureLongPress,
    GtkPopoverMenu,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
} from "@gtkx/jsx/gtk";
import { createPortal } from "@gtkx/react";
import { useState } from "react";
import type { RowMenuProps } from "../types.js";
import type { ItemView } from "./item-view.js";
import { findRowPosition } from "../item-factory.js";
import { type CollectionState, idAt } from "./collection.js";
import { findList } from "./first-header.js";
import { afterLayout } from "./layout.js";
import { findFocusedRow } from "./list-focus.js";
import { scrollToPosition } from "./scrolling.js";

type ViewRowMenuProps = RowMenuProps & {
    view: ItemView | null;
    state: CollectionState;
};

type MenuOpenerProps = Omit<ViewRowMenuProps, "view"> & { view: ItemView };

const MENU_KEYS = "Menu|<Shift>F10";

const getList = (view: ItemView): Gtk.ListBase | null => (view instanceof Gtk.ColumnView ? findList(view) : view);

/** Finds the row or the section header at a point of the view. */
function findRowAt(view: ItemView, x: number, y: number): Gtk.Widget | null {
    const list = getList(view);
    let widget = view.pick(x, y, Gtk.PickFlags.DEFAULT);

    while (widget !== null && widget.getParent() !== list) {
        widget = widget.getParent();
    }

    return widget;
}

/** Returns the part of the row that the view shows. */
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

/** Renders the controllers that open the menu, and the popover that shows it, which is a child of the view. */
function MenuOpener({ view, state, rowMenu, onSetupRowMenu }: MenuOpenerProps): ReactNode {
    const [place, setPlace] = useState<Gdk.Rectangle | null>(null);

    const open = (row: Gtk.Widget, area: Gdk.Rectangle): boolean => {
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
        const row = findRowAt(view, x, y);
        const point = new Gdk.Rectangle({ x: Math.round(x), y: Math.round(y), width: 1, height: 1 });

        if (row !== null && open(row, point)) {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
        }
    };
    const openAtFocus = (): boolean => {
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
    };

    return (
        <>
            <GtkGestureClick
                button={Gdk.BUTTON_SECONDARY}
                onPressed={(_count, x, y, gesture) => openAtPointer(x, y, gesture)}
            />
            <GtkGestureLongPress touchOnly onPressed={openAtPointer} />
            <GtkShortcutController
                shortcuts={
                    <GtkShortcut
                        trigger={<GtkShortcutTrigger accelerator={MENU_KEYS} />}
                        action={<GtkCallbackAction callback={openAtFocus} />}
                    />
                }
            />
            {createPortal(
                <GtkPopoverMenu
                    menuModel={rowMenu}
                    visible={place !== null}
                    onClosed={() => setPlace(null)}
                    pointingTo={place}
                    hasArrow={false}
                    halign={view.getDirection() === Gtk.TextDirection.RTL ? Gtk.Align.END : Gtk.Align.START}
                />,
                view,
            )}
        </>
    );
}

/** Renders the context menu of a view's rows among the view's `controllers`, and nothing for a view without one. */
function RowMenu({ view, rowMenu, ...menu }: ViewRowMenuProps): ReactNode {
    return view === null || rowMenu == null ? null : <MenuOpener {...menu} view={view} rowMenu={rowMenu} />;
}

export { RowMenu };
