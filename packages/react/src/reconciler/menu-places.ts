import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { getTypeName } from "../utils/dismissal.js";
import { focusWithin } from "./focus.js";

/** Where the user is in a popover menu: the page it shows, and the entries whose nested submenus are open. */
type MenuPlace = { page: string | null; labels: unknown[]; hasFocus: boolean };

const notedPlaces = new Map<Gtk.PopoverMenu, MenuPlace>();

/** The nested submenus open in `menu`, from the outermost one. The focus is in the innermost one. */
const getOpenSubmenus = (menu: Gtk.PopoverMenu): Gtk.PopoverMenu[] => {
    const submenus: Gtk.PopoverMenu[] = [];

    for (let child = menu.getFocusChild(); child !== null; child = child.getFocusChild()) {
        if (child instanceof Gtk.PopoverMenu && child.getMapped()) {
            submenus.push(child);
        }
    }

    return submenus;
};

/** Hides `submenus` and focuses the entries that open them. A `popdown` would close the menus around them too. */
const hideSubmenus = (submenus: readonly Gtk.PopoverMenu[]): void => {
    for (const submenu of submenus.toReversed()) {
        submenu.setVisible(false);
        submenu.getParent()?.grabFocus();
    }
};

const getEntryLabel = (submenu: Gtk.PopoverMenu): unknown => {
    const entry = submenu.getParent();

    return entry !== null && getTypeName(entry) === "GtkModelButton" ? getObjectProperty(entry, "text") : null;
};

/** The nested submenu below `widget` that the entry labeled `label` opens. */
const findSubmenu = (widget: Gtk.Widget, label: unknown): Gtk.PopoverMenu | null => {
    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const submenu = child instanceof Gtk.PopoverMenu ? child : findSubmenu(child, label);

        if (submenu !== null && getEntryLabel(submenu) === label) {
            return submenu;
        }
    }

    return null;
};

const findPages = (menu: Gtk.PopoverMenu): Gtk.Stack | null => {
    let child = menu.getChild();

    while (child !== null && !(child instanceof Gtk.Stack)) {
        child = child.getFirstChild();
    }

    return child;
};

const getPlace = (menu: Gtk.PopoverMenu): MenuPlace => ({
    page: menu.visibleSubmenu,
    labels: getOpenSubmenus(menu).map(getEntryLabel),
    hasFocus: (menu.getStateFlags() & Gtk.StateFlags.FOCUS_WITHIN) !== 0,
});

const goBack = (menu: Gtk.PopoverMenu, { page, labels, hasFocus }: MenuPlace): void => {
    if (hasFocus && focusWithin(menu) === null) {
        menu.childFocus(Gtk.DirectionType.TAB_FORWARD);
    }

    if (page !== null && findPages(menu)?.getChildByName(page)) {
        menu.visibleSubmenu = page;
    }

    let parent: Gtk.PopoverMenu | null = menu;

    for (const label of labels) {
        parent = parent && findSubmenu(parent, label);

        if (parent?.getMapped() === false) {
            parent.getParent()?.activate();
        }
    }
};

/** Runs `rebuild`, which makes the pages of `menus` anew, and goes back to where the user was in each. */
const keepingPlaces = (menus: readonly Gtk.PopoverMenu[], rebuild: () => void): void => {
    const places = menus.map((menu) => ({ menu, place: getPlace(menu) }));

    for (const menu of menus) {
        hideSubmenus(getOpenSubmenus(menu));
    }

    rebuild();

    for (const { menu, place } of places) {
        goBack(menu, place);
    }
};

/** The outermost popover menu that holds the focus of each window, as an open one does. */
const getFocusedMenus = (): Gtk.PopoverMenu[] => {
    const toplevels = Gtk.Window.getToplevels();
    const menus: Gtk.PopoverMenu[] = [];

    for (let position = 0; position < toplevels.getNItems(); position += 1) {
        const window = toplevels.getItem(position);
        let widget = window instanceof Gtk.Window ? window.getFocus() : null;
        let menu: Gtk.PopoverMenu | null = null;

        while (widget !== null) {
            menu = widget instanceof Gtk.PopoverMenu ? widget : menu;
            widget = widget.getParent();
        }

        if (menu !== null) {
            menus.push(menu);
        }
    }

    return menus;
};

/**
 * Notes where the user is in the open menus before the commit removes the entry at `index` of `model`, and hides the
 * nested submenu it opens. GTK removes the pages of the submenus below that entry with it, and shows the first page
 * added next, which is another submenu when the commit replaces a section.
 */
const notePlaces = (model: Gio.MenuModel, index: number): void => {
    const removed = model.getItemLink(index, Gio.MENU_LINK_SUBMENU);

    for (const menu of getFocusedMenus()) {
        notedPlaces.getOrInsertComputed(menu, getPlace);
    }

    for (const menu of notedPlaces.keys()) {
        const submenus = getOpenSubmenus(menu);
        const position = submenus.findIndex((submenu) => submenu.getMenuModel() === removed);

        if (position !== -1) {
            hideSubmenus(submenus.slice(position));
        }
    }
};

/**
 * Goes back to the noted places that the entry the commit just added brings back, before the commit writes a
 * `visibleSubmenu` prop.
 */
const restorePlaces = (): void => {
    for (const [menu, place] of notedPlaces) {
        if (menu.getMapped()) {
            goBack(menu, place);
        }
    }
};

const forgetPlaces = (): void => {
    notedPlaces.clear();
};

export { forgetPlaces, keepingPlaces, notePlaces, restorePlaces };
