import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkGestureClick, type GtkPopoverMenuProps } from "@gtkx/jsx/gtk";
import { useRef, useState } from "react";
import type { ColumnViewColumn } from "../types.js";
import { findChildAt, getPointArea, ViewMenu } from "./view-menu.js";

type HeaderMenusProps = {
    view: Gtk.ColumnView | null;
    columns: readonly ColumnViewColumn<never>[];
};

type MenuOpenerProps = {
    view: Gtk.ColumnView;
    column: ColumnViewColumn<never>;
};

function getMenuModel({ headerMenu }: ColumnViewColumn<never>): GtkPopoverMenuProps["menuModel"] {
    return headerMenu instanceof Gio.MenuModel ? headerMenu : <>{headerMenu}</>;
}

function findColumnId(view: Gtk.ColumnView, x: number, y: number): string | null {
    const header = view.getFirstChild();
    const title = findChildAt(view, header, x, y);
    const index = [...(header?.observeChildren() ?? [])].findIndex((child) => child === title);
    const column = [...view.getColumns()][index];

    return column instanceof Gtk.ColumnViewColumn ? column.getId() : null;
}

function MenuOpener({ view, column }: MenuOpenerProps): ReactNode {
    const [place, setPlace] = useState<Gdk.Rectangle | null>(null);
    const popover = useRef<Gtk.PopoverMenu>(null);

    const openAtPointer = (x: number, y: number, gesture: Gtk.Gesture): void => {
        if (popover.current?.getMenuModel() != null && findColumnId(view, x, y) === column.id) {
            setPlace(getPointArea(x, y));
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
        }
    };

    return (
        <>
            <GtkGestureClick
                button={Gdk.BUTTON_SECONDARY}
                propagationPhase={Gtk.PropagationPhase.CAPTURE}
                onPressed={(_count, x, y, gesture) => openAtPointer(x, y, gesture)}
            />
            <ViewMenu
                ref={popover}
                view={view}
                menuModel={getMenuModel(column)}
                customChildren={column.headerMenuCustomChildren}
                place={place}
                onClosed={() => setPlace(null)}
            />
        </>
    );
}

function HeaderMenus({ view, columns }: HeaderMenusProps): ReactNode {
    return view === null
        ? null
        : columns
              .filter((column) => column.headerMenuCustomChildren != null)
              .map((column) => <MenuOpener key={column.id} view={view} column={column} />);
}

export { getMenuModel, HeaderMenus };
