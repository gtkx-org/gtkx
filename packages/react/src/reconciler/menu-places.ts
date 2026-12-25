import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import type * as GObject from "@gtkx/gi/gobject";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { getTypeName } from "../utils/dismissal.js";
import { focusWithin, regrabFocus } from "./focus.js";
import { ELEMENT_KIND, elementNodes, type ParentNode } from "./node.js";

/**
 * Where the user is in a popover menu: the names of the pages that lead to the one it shows, that page, and the
 * entries whose nested submenus are open.
 */
type MenuPlace = { path: string[]; page: Gtk.Widget | null; labels: unknown[]; hasFocus: boolean };

const FIRST_PAGE = "main";
const MENU_LINKS: readonly string[] = [Gio.MENU_LINK_SECTION, Gio.MENU_LINK_SUBMENU];
const notedPlaces = new Map<Gtk.PopoverMenu, MenuPlace>();

const itemRange = (position: number, count: number): number[] =>
    Array.from({ length: count }, (_, offset) => position + offset);

const linkedMenuModels = (model: Gio.MenuModel, index: number): Gio.MenuModel[] =>
    MENU_LINKS.flatMap((link) => model.getItemLink(index, link) ?? []);

/** The models at any depth below the entry at `index` of `model`, each after those below it. */
const nestedMenuModels = (model: Gio.MenuModel, index: number): Gio.MenuModel[] =>
    linkedMenuModels(model, index).flatMap((linked) => [
        ...itemRange(0, linked.getNItems()).flatMap((entry) => nestedMenuModels(linked, entry)),
        linked,
    ]);

const hasSubmenuEntry = (model: Gio.MenuModel): boolean =>
    itemRange(0, model.getNItems()).some((index) => model.getItemLink(index, Gio.MENU_LINK_SUBMENU) !== null);

const getEntryProperty = (widget: Gtk.Widget, name: string): unknown =>
    getTypeName(widget) === "GtkModelButton" ? getObjectProperty(widget, name) : null;

/** The nested menu that `entry` opens. */
const getSubmenu = (entry: Gtk.Widget): Gtk.PopoverMenu | null => {
    const submenu = getEntryProperty(entry, "popover");

    return submenu instanceof Gtk.PopoverMenu ? submenu : null;
};

/** The first entry below `widget`, outside its nested menus, that `isMatch` accepts. */
const findEntry = (widget: Gtk.Widget, isMatch: (entry: Gtk.Widget) => boolean): Gtk.Widget | null => {
    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        if (getTypeName(child) === "GtkModelButton") {
            if (isMatch(child)) {
                return child;
            }
        } else if (!(child instanceof Gtk.Popover)) {
            const entry = findEntry(child, isMatch);

            if (entry !== null) {
                return entry;
            }
        }
    }

    return null;
};

/** The entries whose nested menus are open in `menu`, from the outermost one. */
const getOpenEntries = (menu: Gtk.PopoverMenu): Gtk.Widget[] => {
    const entry = findEntry(menu, (candidate) => getSubmenu(candidate)?.getMapped() === true);
    const submenu = entry && getSubmenu(entry);

    return entry === null || submenu === null ? [] : [entry, ...getOpenEntries(submenu)];
};

/**
 * Closes the nested menus open in `menu`, and gives the focus back to the widget that had it.
 *
 * TODO: GTK 4.22 keeps a nested menu as the open one of `menu` when it is hidden or its entry is removed, until the
 * Left key or another entry closes it, and a `popdown` closes the menus around it too. This therefore hides the nested
 * menus and moves the focus as that key does. Remove once a GTK release keeps no such menu and GTKX requires it.
 */
const closeSubmenus = (menu: Gtk.PopoverMenu): void => {
    const open = getOpenEntries(menu);
    const entry = open[0] ?? findEntry(menu, (candidate) => getSubmenu(candidate) !== null);

    if (entry === null || !menu.getMapped()) {
        return;
    }

    const focus = menu.getRoot()?.getFocus() ?? null;

    for (const opened of open.toReversed()) {
        getSubmenu(opened)?.setVisible(false);
    }

    menu.getChild()?.grabFocus();
    entry.grabFocus();
    menu.childFocus(Gtk.DirectionType.LEFT);

    if (focus !== null && !focus.isAncestor(entry)) {
        regrabFocus(focus);
    }
};

/** Closes the nested menu open in `menu`, at any depth, whose entry goes away with `models`. */
const closeRemovedSubmenus = (menu: Gtk.PopoverMenu, models: readonly Gio.MenuModel[]): void => {
    const [entry] = getOpenEntries(menu);
    const submenu = entry === undefined ? null : getSubmenu(entry);
    const model = submenu?.getMenuModel() ?? null;

    if (submenu === null || model === null || models.includes(model)) {
        closeSubmenus(menu);
    } else {
        closeRemovedSubmenus(submenu, models);
    }
};

const findPages = (menu: Gtk.PopoverMenu): Gtk.Stack | null => {
    let child = menu.getChild();

    while (child !== null && !(child instanceof Gtk.Stack)) {
        child = child.getFirstChild();
    }

    return child;
};

/** The names of the pages that lead to the page `name`, which ends them. The title of a page names the one before it. */
const getPagePath = (pages: Gtk.Stack, name: string | null): string[] => {
    const path: string[] = [];
    let page: unknown = name;

    while (typeof page === "string" && !path.includes(page)) {
        path.unshift(page);
        const title = pages.getChildByName(page)?.getFirstChild() ?? null;
        page = title && getEntryProperty(title, "menu-name");
    }

    return path;
};

const getPlace = (menu: Gtk.PopoverMenu): MenuPlace => {
    const pages = findPages(menu);

    return {
        path: pages === null ? [] : getPagePath(pages, menu.visibleSubmenu),
        page: pages?.getVisibleChild() ?? null,
        labels: getOpenEntries(menu).map((entry) => getEntryProperty(entry, "text")),
        hasFocus: (menu.getStateFlags() & Gtk.StateFlags.FOCUS_WITHIN) !== 0,
    };
};

/** Opens each page of `path` from its entry, as the user does, which tells the page the entry it goes back to. */
const openPages = (pages: Gtk.Stack, path: readonly string[]): void => {
    let page = pages.getChildByName(FIRST_PAGE);

    for (const name of path.slice(1)) {
        if (page !== null) {
            findEntry(page, (entry) => getEntryProperty(entry, "menu-name") === name)?.activate();
        }

        page = pages.getChildByName(name);
    }
};

/** Shows the last page of the path of `place` that `menu` still has, unless it shows the noted page already. */
const goBackToPage = (menu: Gtk.PopoverMenu, { path, page, hasFocus }: MenuPlace): void => {
    const pages = findPages(menu);

    if (pages === null || pages.getVisibleChild() === page) {
        return;
    }

    const missing = path.findIndex((name) => pages.getChildByName(name) === null);
    const reachable = missing === -1 ? path : path.slice(0, missing);
    const name = reachable.at(-1);

    if (hasFocus && reachable.length > 1) {
        openPages(pages, reachable);
    } else if (name !== undefined) {
        menu.visibleSubmenu = name;
    }
};

const goBack = (menu: Gtk.PopoverMenu, place: MenuPlace): void => {
    goBackToPage(menu, place);

    if (!place.hasFocus) {
        return;
    }

    if (focusWithin(menu) === null) {
        menu.childFocus(Gtk.DirectionType.TAB_FORWARD);
    }

    let parent: Gtk.PopoverMenu | null = menu;

    for (const label of place.labels) {
        const entry: Gtk.Widget | null =
            parent && findEntry(parent, (item) => getEntryProperty(item, "text") === label);
        parent = entry && getSubmenu(entry);

        if (parent?.getMapped() === false) {
            entry?.activate();
        }
    }
};

/** Runs `rebuild`, which makes the pages of `menus` anew, and goes back to where the user was in each. */
const keepingPlaces = (menus: readonly Gtk.PopoverMenu[], rebuild: () => void): void => {
    const places = menus.map((menu) => ({ menu, place: getPlace(menu) }));

    for (const menu of menus) {
        closeSubmenus(menu);
    }

    rebuild();

    for (const { menu, place } of places) {
        goBack(menu, place);
    }
};

/** Runs `write`, which sets the prop `name` of `object`, and keeps the place of the user in a menu that it rebuilds. */
const keepingMenuPlace = (object: GObject.Object, name: string, write: () => void): void => {
    if ((name === "menuModel" || name === "flags") && object instanceof Gtk.PopoverMenu && object.getMapped()) {
        keepingPlaces([object], write);
    } else {
        write();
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

/** The object of the element that shows the rendered `model` as its menu, at any depth. */
const findMenuHost = (model: Gio.MenuModel): GObject.Object | null => {
    let node: ParentNode | null = elementNodes.get(model) ?? null;

    while (
        node !== null &&
        (node.kind !== ELEMENT_KIND || node.object instanceof Gio.MenuModel || node.object instanceof Gio.MenuItem)
    ) {
        node = node.parent;
    }

    return node?.object ?? null;
};

/**
 * Notes where the user is in the open menus, and removes the entry at `index` of `model` from them and from `menus`,
 * which show it. The nested menus that go with the entry close first.
 *
 * TODO: GTK 4.22 removes the page of a submenu only together with its own entry, so the pages below a removed section,
 * or below the entry of an outer submenu, stay in the menu. Each model below the entry therefore announces that its
 * entries are gone, from the innermost one, and announces them again for any other menu that shows it. Remove once a
 * GTK release removes those pages and GTKX requires it.
 */
const removeMenuEntry = (model: Gio.Menu, index: number, menus: readonly Gtk.PopoverMenu[]): void => {
    const removed = [...new Set(nestedMenuModels(model, index))];
    const announced = removed.filter(hasSubmenuEntry);
    const opensSubmenu = announced.length > 0 || model.getItemLink(index, Gio.MENU_LINK_SUBMENU) !== null;

    for (const menu of new Set([...getFocusedMenus(), ...menus.filter((shown) => shown.getMapped())])) {
        notedPlaces.getOrInsertComputed(menu, getPlace);

        if (opensSubmenu) {
            closeRemovedSubmenus(menu, removed);
        }
    }

    for (const nested of announced) {
        nested.itemsChanged(0, nested.getNItems(), 0);
    }

    model.remove(index);

    for (const nested of announced) {
        nested.itemsChanged(0, 0, nested.getNItems());
    }
};

/**
 * Goes back to the noted places, or as near to them as the entries that the menus have now lead, before the commit
 * writes a `visibleSubmenu` prop.
 */
const restorePlaces = (): void => {
    for (const [menu, place] of notedPlaces) {
        if (menu.getMapped()) {
            goBack(menu, place);
            place.page = findPages(menu)?.getChildByName(place.path.at(-1) ?? FIRST_PAGE) ?? place.page;
        }
    }
};

const forgetPlaces = (): void => {
    notedPlaces.clear();
};

export {
    findMenuHost,
    forgetPlaces,
    itemRange,
    keepingMenuPlace,
    keepingPlaces,
    linkedMenuModels,
    MENU_LINKS,
    removeMenuEntry,
    restorePlaces,
};
