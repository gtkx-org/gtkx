import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkGestureClick, type GtkPopoverMenuProps } from "@gtkx/jsx/gtk";
import { createLogger, type Logger } from "@gtkx/utils";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { future } from "virtual:gtkx-config";
import type { ColumnViewColumn } from "../types.js";
import {
    closeHeader,
    findFocusedTitle,
    focusTitle,
    getHeader,
    getTitles,
    type HasMenu,
    HeaderKeys,
} from "./header-keys.js";
import { findChildAt, getPointArea, ViewMenu } from "./view-menu.js";

type HeaderMenusProps = {
    view: Gtk.ColumnView | null;
    columns: readonly ColumnViewColumn<never>[];
    hasUnfocusableHeaders?: boolean | undefined;
};

type HeaderControlsProps = HeaderMenusProps & { view: Gtk.ColumnView; hasUnfocusableHeaders: boolean };

type HeaderMenuProps = {
    view: Gtk.ColumnView;
    column: ColumnViewColumn<never>;
    popovers: Map<string, Gtk.PopoverMenu>;
    place: Gdk.Rectangle | null;
    onClosed: () => void;
};

type OpenMenu = { id: string; place: Gdk.Rectangle; title: Gtk.Widget | null };

const log: Logger = createLogger("components");
let hasWarned = false;

function warnUnfocusableHeaders(columns: readonly ColumnViewColumn<never>[]): void {
    if (hasWarned || !columns.some(({ isSortable, headerMenu }) => isSortable === true || headerMenu != null)) {
        return;
    }

    hasWarned = true;

    log.warn(
        "The headers of a ColumnView sort and open their menu only with a pointer. In GTKX 3, Tab and the arrow keys " +
            "will reach them; set future.v3FocusableColumnHeaders to let them now, or hasUnfocusableHeaders on the view " +
            "to keep them out of the keyboard focus.",
    );
}

const getMenuModel = ({ headerMenu }: ColumnViewColumn<never>): GtkPopoverMenuProps["menuModel"] =>
    headerMenu instanceof Gio.MenuModel ? headerMenu : <>{headerMenu}</>;

const opensOwnMenu = ({ headerMenu, headerMenuCustomChildren }: ColumnViewColumn<never>): boolean =>
    headerMenuCustomChildren != null || (future.v3FocusableColumnHeaders && headerMenu != null);

function findColumnId(view: Gtk.ColumnView, x: number, y: number): string | null {
    const title = findChildAt(view, getHeader(view), x, y);

    return (
        getTitles(view)
            .find((candidate) => candidate.title === title)
            ?.column.getId() ?? null
    );
}

const HeaderMenu = ({ view, column, popovers, place, onClosed }: HeaderMenuProps): ReactNode => (
    <ViewMenu
        ref={(popover) => {
            if (popover !== null) {
                popovers.set(column.id, popover);
            }

            return () => {
                popovers.delete(column.id);
            };
        }}
        view={view}
        menuModel={getMenuModel(column)}
        customChildren={column.headerMenuCustomChildren}
        place={place}
        onClosed={onClosed}
    />
);

function HeaderControls({ view, columns, hasUnfocusableHeaders }: HeaderControlsProps): ReactNode {
    const [menu, setMenu] = useState<OpenMenu | null>(null);
    const [popovers] = useState(() => new Map<string, Gtk.PopoverMenu>());
    const hasMenu: HasMenu = (id): id is string => id !== null && popovers.get(id)?.getMenuModel() != null;

    const openAtPointer = (x: number, y: number, gesture: Gtk.Gesture): void => {
        const id = findColumnId(view, x, y);

        if (hasMenu(id)) {
            setMenu({ id, place: getPointArea(x, y), title: null });
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
        }
    };

    const close = ({ id, title }: OpenMenu): void => {
        setMenu((current) => (current?.id === id ? null : current));

        if (title !== null && !hasUnfocusableHeaders) {
            focusTitle(view, title);
        }
    };

    useLayoutEffect(() => {
        if (hasUnfocusableHeaders && findFocusedTitle(view) !== null) {
            closeHeader(view);
        }
    }, [view, hasUnfocusableHeaders]);

    return (
        <>
            <GtkGestureClick
                button={Gdk.BUTTON_SECONDARY}
                propagationPhase={Gtk.PropagationPhase.CAPTURE}
                onPressed={(_count, x, y, gesture) => openAtPointer(x, y, gesture)}
            />
            {future.v3FocusableColumnHeaders && !hasUnfocusableHeaders && (
                <HeaderKeys
                    view={view}
                    hasMenu={hasMenu}
                    onOpenMenu={(id, title, place) => setMenu({ id, title, place })}
                />
            )}
            {columns.filter(opensOwnMenu).map((column) => (
                <HeaderMenu
                    key={column.id}
                    view={view}
                    column={column}
                    popovers={popovers}
                    place={menu?.id === column.id ? menu.place : null}
                    onClosed={() => menu !== null && close(menu)}
                />
            ))}
        </>
    );
}

function HeaderMenus({ view, columns, hasUnfocusableHeaders = false }: HeaderMenusProps): ReactNode {
    if (process.env.NODE_ENV !== "production" && !future.v3FocusableColumnHeaders && !hasUnfocusableHeaders) {
        warnUnfocusableHeaders(columns);
    }

    return view !== null && (future.v3FocusableColumnHeaders || columns.some(opensOwnMenu)) ? (
        <HeaderControls view={view} columns={columns} hasUnfocusableHeaders={hasUnfocusableHeaders} />
    ) : null;
}

export { getMenuModel, HeaderMenus, opensOwnMenu };
