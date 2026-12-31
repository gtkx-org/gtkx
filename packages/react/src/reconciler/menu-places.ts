import type * as GObject from "@gtkx/gi/gobject";
import { MENU_ITEM_ATTRIBUTES } from "@gtkx/config/elements";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { getTypeName } from "../utils/dismissal.js";
import { focusWithin, regrabFocus } from "./focus.js";
import { ELEMENT_KIND, elementNodes, type ParentNode } from "./node.js";
import { applyWrite } from "./signals.js";

type MenuEntry = { label: unknown; submenu: Gio.MenuModel | null };
type OpenSubmenu = MenuEntry & { others: (Gio.MenuModel | null)[] };
type NestedEntry = MenuEntry & { entry: Gtk.Widget; menu: Gtk.PopoverMenu };
type OpenEntry = NestedEntry & OpenSubmenu;
type ItemEntry = MenuEntry & { model: Gio.MenuModel; index: number };
type ShownEntry = MenuEntry & { widget: Gtk.Widget; choice: string; identity: string };
type NotedFocus = { widget: Gtk.Widget; entries: ShownEntry[]; position: number };

type MenuPlace = {
    path: OpenSubmenu[];
    page: Gtk.Widget | null;
    open: OpenEntry[];
    isMapped: boolean;
    hasFocus: boolean;
    focus: NotedFocus | null;
};

type OpenMenu = { menu: Gtk.PopoverMenu; opened: OpenEntry | null };
type OpenedPage = { entry: Gtk.Widget; page: Gtk.Widget };

type ShownMenu = {
    menu: Gtk.PopoverMenu;
    model: Gio.MenuModel | null;
    topmost: Gtk.Widget;
    isNested: boolean;
    models: Set<Gio.MenuModel>;
    names: Map<unknown, number>;
};

type MenuHost = { host: GObject.Object | null; models: Gio.MenuModel[] };

const FIRST_PAGE = "main";
const MENU_LINKS: readonly string[] = [Gio.MENU_LINK_SECTION, Gio.MENU_LINK_SUBMENU];
const ENTRY_TRAITS = ["identity", "choice", "label"] as const;
const notedPlaces = new Map<Gtk.PopoverMenu, MenuPlace>();
const openMenus = new Map<Gtk.PopoverMenu, OpenMenu[]>();
const hostMenus = new Map<Gtk.Widget, Gtk.PopoverMenu[]>();
const nestedEntries = new Map<Gtk.PopoverMenu, NestedEntry[]>();
const shownMenus = new Map<Gtk.PopoverMenu, ShownMenu>();
const emptiedMenus = new Map<Gtk.PopoverMenu, ShownMenu>();
const refillWork = new Map<GObject.Object, () => void>();

const itemRange = (position: number, count: number): number[] =>
    Array.from({ length: count }, (_, offset) => position + offset);

const linkedMenuModels = (model: Gio.MenuModel, index: number): Gio.MenuModel[] =>
    MENU_LINKS.flatMap((link) => model.getItemLink(index, link) ?? []);

const nestedMenuModels = (model: Gio.MenuModel, index: number): Gio.MenuModel[] =>
    linkedMenuModels(model, index).flatMap((linked) => [
        ...itemRange(0, linked.getNItems()).flatMap((entry) => nestedMenuModels(linked, entry)),
        linked,
    ]);

const hasSubmenuEntry = (model: Gio.MenuModel): boolean =>
    itemRange(0, model.getNItems()).some((index) => model.getItemLink(index, Gio.MENU_LINK_SUBMENU) !== null);

const getItemLabel = (model: Gio.MenuModel, index: number): unknown =>
    model.getItemAttributeValue(index, Gio.MENU_ATTRIBUTE_LABEL, null)?.getString()[0] ?? null;

const getItemText = ({ model, index, label }: ItemEntry): string =>
    new Gtk.Label({
        label: typeof label === "string" ? label : "",
        useMarkup: model.getItemAttributeValue(index, MENU_ITEM_ATTRIBUTES.useMarkup, null) !== null,
        useUnderline: true,
    }).getText();

const getItemChoice = ({ model, index, submenu }: ItemEntry): string =>
    [Gio.MENU_ATTRIBUTE_ACTION, Gio.MENU_ATTRIBUTE_TARGET]
        .map((name) => model.getItemAttributeValue(index, name, null)?.print(true))
        .concat(submenu === null ? "item" : "submenu")
        .join(" ");

const getMenuEntries = (model: Gio.MenuModel): ItemEntry[] =>
    itemRange(0, model.getNItems()).flatMap((index) => {
        const submenu = model.getItemLink(index, Gio.MENU_LINK_SUBMENU);
        const section = submenu === null ? model.getItemLink(index, Gio.MENU_LINK_SECTION) : null;

        return section === null
            ? [{ label: getItemLabel(model, index), submenu, model, index }]
            : getMenuEntries(section);
    });

const opensSubmenus = (model: Gio.MenuModel): boolean =>
    itemRange(0, model.getNItems()).some((index) => {
        const section = model.getItemLink(index, Gio.MENU_LINK_SECTION);

        return model.getItemLink(index, Gio.MENU_LINK_SUBMENU) !== null || (section !== null && opensSubmenus(section));
    });

const getPageNames = (model: Gio.MenuModel, index: number): unknown[] => {
    const submenu = model.getItemLink(index, Gio.MENU_LINK_SUBMENU);
    const linked = submenu ?? model.getItemLink(index, Gio.MENU_LINK_SECTION);

    const names =
        linked === null ? [] : itemRange(0, linked.getNItems()).flatMap((position) => getPageNames(linked, position));

    return submenu === null ? names : [getItemLabel(model, index) ?? FIRST_PAGE, ...names];
};

const noteSubmenu = ({ label, submenu }: MenuEntry, entries: readonly MenuEntry[]): OpenSubmenu => ({
    label,
    submenu,
    others: entries.map((entry) => entry.submenu).filter((other) => other !== submenu),
});

const findReturnedEntry = <T extends MenuEntry>(entries: readonly T[], noted: OpenSubmenu): T | undefined =>
    entries.find(({ submenu }) => submenu === noted.submenu) ??
    entries.find(({ label, submenu }) => submenu !== null && label === noted.label && !noted.others.includes(submenu));

const getSubmenuPaths = (model: Gio.MenuModel, name: string): OpenSubmenu[][] => {
    const entries = getMenuEntries(model);

    return entries.flatMap((entry) => {
        if (entry.submenu === null) {
            return [];
        }

        const submenu = noteSubmenu(entry, entries);
        const paths = getSubmenuPaths(entry.submenu, name).map((path) => [submenu, ...path]);

        return entry.label === name ? [[submenu], ...paths] : paths;
    });
};

const getEntryProperty = (widget: Gtk.Widget, name: string): unknown =>
    getTypeName(widget) === "GtkModelButton" ? getObjectProperty(widget, name) : null;

const getEntries = (widget: Gtk.Widget): Gtk.Widget[] => {
    const entries: Gtk.Widget[] = [];

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        if (getTypeName(child) === "GtkModelButton") {
            entries.push(child);
        } else if (!(child instanceof Gtk.Popover)) {
            entries.push(...getEntries(child));
        }
    }

    return entries;
};

const getPageEntries = (page: Gtk.Widget, model: Gio.MenuModel): ShownEntry[] => {
    const title = page.getFirstChild();

    const buttons = getEntries(page)
        .filter((widget) => widget !== title)
        .map((widget) => ({ widget, text: getEntryProperty(widget, "text") }));

    return getMenuEntries(model).flatMap((entry) => {
        const text = getItemText(entry);
        const position = buttons.findIndex((button) => button.text === text);
        const [button] = position === -1 ? [] : buttons.splice(position, 1);

        if (button === undefined) {
            return [];
        }

        const { label, submenu } = entry;
        const choice = getItemChoice(entry);

        return [{ label, submenu, widget: button.widget, choice, identity: `${choice} ${String(label)}` }];
    });
};

const isNesting = (menu: Gtk.PopoverMenu): boolean => (menu.getFlags() & Gtk.PopoverMenuFlags.NESTED) !== 0;

const getNestedEntries = (menu: Gtk.PopoverMenu): NestedEntry[] => {
    const model = menu.getMenuModel();

    if (model === null || !isNesting(menu) || !opensSubmenus(model)) {
        return [];
    }

    return getEntries(menu).flatMap((entry) => {
        const submenu = getObjectProperty(entry, "popover");

        return submenu instanceof Gtk.PopoverMenu
            ? [{ entry, label: getObjectProperty(entry, "text"), submenu: submenu.getMenuModel(), menu: submenu }]
            : [];
    });
};

const getNestedMenus = (menu: Gtk.PopoverMenu): Gtk.PopoverMenu[] =>
    getNestedEntries(menu).flatMap(({ menu: nested }) => [nested, ...getNestedMenus(nested)]);

const getMenus = (object: GObject.Object | null): Gtk.PopoverMenu[] => {
    if (object instanceof Gtk.PopoverMenu) {
        return [object];
    }

    if (object instanceof Gtk.MenuButton || object instanceof Adw.SplitButton) {
        return getMenus(object.getPopover());
    }

    const menus: Gtk.PopoverMenu[] = [];

    if (object instanceof Gtk.PopoverMenuBar) {
        for (let entry = object.getFirstChild(); entry !== null; entry = entry.getNextSibling()) {
            menus.push(...getMenus(entry.getLastChild()));
        }
    }

    return menus;
};

const getOpenEntries = (menu: Gtk.PopoverMenu): OpenEntry[] => {
    const entries = menu.getMapped() ? (nestedEntries.get(menu) ?? getNestedEntries(menu)) : [];
    const open = entries.find((entry) => entry.menu.getMapped());

    return open === undefined ? [] : [{ ...open, ...noteSubmenu(open, entries) }, ...getOpenEntries(open.menu)];
};

const closeSubmenus = (menu: Gtk.PopoverMenu): void => {
    if (!menu.getMapped()) {
        return;
    }

    const open = getOpenEntries(menu);
    const { entry } = open[0] ?? getNestedEntries(menu)[0] ?? {};

    if (entry === undefined) {
        return;
    }

    const focus = menu.getRoot()?.getFocus() ?? null;

    for (const opened of open.toReversed()) {
        opened.menu.setVisible(false);
    }

    menu.getChild()?.grabFocus();
    entry.grabFocus();
    menu.childFocus(Gtk.DirectionType.LEFT);

    if (focus !== null && !focus.isAncestor(entry)) {
        regrabFocus(focus);
    }
};

const getOpenMenus = (menu: Gtk.PopoverMenu): OpenMenu[] => {
    const open = getOpenEntries(menu);

    return [menu, ...open.map((entry) => entry.menu)].map((shown, index) => ({
        menu: shown,
        opened: open[index] ?? null,
    }));
};

const closeChangedSubmenus = (
    menu: Gtk.PopoverMenu,
    models: readonly Gio.MenuModel[],
    emptied: readonly Gtk.PopoverMenu[],
): void => {
    const open = openMenus.getOrInsertComputed(menu, getOpenMenus);

    const position = open.findIndex(
        ({ opened }) =>
            opened === null ||
            opened.submenu === null ||
            models.includes(opened.submenu) ||
            emptied.includes(opened.menu),
    );

    const [around] = position === -1 ? [] : open.splice(position);

    if (around !== undefined) {
        closeSubmenus(around.menu);
    }
};

const findPages = (menu: Gtk.PopoverMenu): Gtk.Stack | null => {
    let child = menu.getChild();

    while (child !== null && !(child instanceof Gtk.Stack)) {
        child = child.getFirstChild();
    }

    return child;
};

const isPageOf = (page: Gtk.Widget, model: Gio.MenuModel | null): boolean => {
    if (!(model instanceof Gio.Menu) || !model.isMutable()) {
        return false;
    }

    const count = getEntries(page).length;
    model.insert(0, null, null);
    const isShown = getEntries(page).length > count;
    model.remove(0);

    return isShown;
};

const getPagePath = (menu: Gtk.PopoverMenu, pages: Gtk.Stack): OpenSubmenu[] => {
    const page = pages.getVisibleChild();
    const model = menu.getMenuModel();
    const name = pages.getVisibleChildName();

    if (page === null || model === null || name === null || page === pages.getChildByName(FIRST_PAGE)) {
        return [];
    }

    const paths = getSubmenuPaths(model, name);

    return paths.find((path) => paths.length === 1 || isPageOf(page, path.at(-1)?.submenu ?? null)) ?? [];
};

const getShownEntries = (menu: Gtk.PopoverMenu): ShownEntry[] => {
    const pages = findPages(menu);
    const page = pages?.getVisibleChild() ?? null;
    const model = pages === null ? null : (getPagePath(menu, pages).at(-1)?.submenu ?? menu.getMenuModel());

    return page === null || model === null ? [] : getPageEntries(page, model);
};

const noteFocus = (menu: Gtk.PopoverMenu): NotedFocus | null => {
    const widget = focusWithin(menu);

    if (widget === null) {
        return null;
    }

    const entries = getShownEntries(menu);

    return { widget, entries, position: entries.findIndex((entry) => entry.widget === widget) };
};

const getPlace = (menu: Gtk.PopoverMenu): MenuPlace => {
    const pages = findPages(menu);
    const open = getOpenEntries(menu);

    return {
        path: pages === null ? [] : getPagePath(menu, pages),
        page: pages?.getVisibleChild() ?? null,
        open,
        isMapped: menu.getMapped(),
        hasFocus: (menu.getStateFlags() & Gtk.StateFlags.FOCUS_WITHIN) !== 0,
        focus: noteFocus(open.at(-1)?.menu ?? menu),
    };
};

const getSubmenuPages = (pages: Gtk.Stack, label: unknown): Gtk.Widget[] => {
    const named: Gtk.Widget[] = [];

    for (let page = pages.getFirstChild()?.getNextSibling() ?? null; page !== null; page = page.getNextSibling()) {
        if (pages.getPage(page).getName() === label) {
            named.push(page);
        }
    }

    return named;
};

const getOpenedPages = (menu: Gtk.PopoverMenu, pages: Gtk.Stack, path: readonly OpenSubmenu[]): OpenedPage[] => {
    const opened: OpenedPage[] = [];
    let model = menu.getMenuModel();
    let page = pages.getChildByName(FIRST_PAGE);

    for (const noted of path) {
        const entries = model === null || page === null ? [] : getPageEntries(page, model);
        const returned = findReturnedEntry(entries, noted);

        if (returned === undefined) {
            break;
        }

        const named = getSubmenuPages(pages, returned.label);
        page = named.find((candidate) => named.length === 1 || isPageOf(candidate, returned.submenu)) ?? null;
        model = returned.submenu;

        if (page === null) {
            break;
        }

        opened.push({ entry: returned.widget, page });
    }

    return opened;
};

const openPage = (pages: Gtk.Stack, { entry, page }: OpenedPage): void => {
    const name = pages.getPage(page).getName() ?? "";
    const earlier: Gtk.StackPage[] = [];
    let found = getEntryProperty(entry, "menu-name") === name ? pages.getChildByName(name) : null;

    while (found !== null && found !== page) {
        const other = pages.getPage(found);
        earlier.push(other);
        other.setName("");
        found = pages.getChildByName(name);
    }

    entry.activate();

    for (const other of earlier) {
        other.setName(name);
    }
};

const didGoBackToPage = (menu: Gtk.PopoverMenu, { path, page, hasFocus }: MenuPlace): boolean => {
    const pages = findPages(menu);

    if (pages === null || pages.getVisibleChild() === page) {
        return true;
    }

    const opened = getOpenedPages(menu, pages, path);

    if (hasFocus && opened.length > 0) {
        for (const target of opened) {
            openPage(pages, target);
        }
    } else {
        const last = opened.at(-1)?.page ?? pages.getChildByName(FIRST_PAGE);

        if (last !== null) {
            pages.setVisibleChild(last);
        }
    }

    return opened.length === path.length;
};

const getReturnTargets = (entries: readonly ShownEntry[], noted: NotedFocus): ShownEntry[] => {
    const { position } = noted;
    const focused = noted.entries[position];

    if (focused === undefined) {
        return [];
    }

    const alike = ENTRY_TRAITS.flatMap((trait) => {
        const isAlike = (entry: ShownEntry): boolean => entry[trait] === focused[trait];
        const place = noted.entries.slice(0, position).filter(isAlike).length;

        return entries.filter(isAlike)[place] ?? [];
    });

    return [...alike, ...entries.slice(position), ...entries.slice(0, position).toReversed()];
};

const returnFocus = (menu: Gtk.PopoverMenu, noted: NotedFocus): void => {
    const { widget } = noted;

    if (widget.getMapped() && widget.isAncestor(menu)) {
        regrabFocus(widget);
    } else {
        getReturnTargets(getShownEntries(menu), noted).some((entry) => entry.widget.grabFocus());
    }
};

const goBack = (menu: Gtk.PopoverMenu, place: MenuPlace): void => {
    const isOnPage = didGoBackToPage(menu, place);

    if (!place.hasFocus) {
        return;
    }

    let innermost: Gtk.PopoverMenu | null = menu;

    for (const noted of place.open) {
        const returned: NestedEntry | undefined =
            innermost === null ? undefined : findReturnedEntry(getNestedEntries(innermost), noted);

        innermost = returned?.menu ?? null;

        if (innermost?.getMapped() === false) {
            returned?.entry.activate();
        }
    }

    if (isOnPage && innermost !== null && place.focus !== null) {
        returnFocus(innermost, place.focus);
    }

    if (focusWithin(menu) === null) {
        menu.childFocus(Gtk.DirectionType.TAB_FORWARD);
    }
};

const getTopmost = (widget: Gtk.Widget): Gtk.Widget => {
    let topmost = widget;

    for (let parent = widget.getParent(); parent !== null; parent = parent.getParent()) {
        topmost = parent;
    }

    return topmost;
};

const emptyMenus = (menus: readonly Gtk.PopoverMenu[]): void => {
    for (const menu of [...menus.flatMap(getNestedMenus), ...menus]) {
        menu.setMenuModel(new Gio.Menu());
    }
};

const keepingPlaces = (menus: readonly Gtk.PopoverMenu[], rebuild: () => void): void => {
    const places = menus.map((menu) => ({ menu, place: getPlace(menu) }));

    for (const menu of menus) {
        closeSubmenus(menu);
    }

    rebuild();
    openMenus.clear();
    nestedEntries.clear();

    for (const { menu, place } of places) {
        goBack(menu, place);
    }
};

const keepingMenuPlace = (object: GObject.Object, name: string, write: () => void): void => {
    if (name === "visibleSubmenu" && object instanceof Gtk.PopoverMenu) {
        notedPlaces.delete(object);
    }

    if (name !== "menuModel" && name !== "flags") {
        write();

        return;
    }

    flushMenus();

    const menus = getMenus(object)
        .flatMap((menu) => [menu, ...getNestedMenus(menu)])
        .map((menu) => ({ menu, topmost: getTopmost(menu) }));

    if (object instanceof Gtk.PopoverMenu && object.getMapped()) {
        keepingPlaces([object], write);
    } else {
        write();
    }

    emptyMenus(menus.filter(({ menu, topmost }) => getTopmost(menu) !== topmost).map(({ menu }) => menu));
};

const getWindows = (): Gtk.Window[] => {
    const toplevels = Gtk.Window.getToplevels();

    return itemRange(0, toplevels.getNItems()).flatMap((position) => {
        const window = toplevels.getItem(position);

        return window instanceof Gtk.Window ? [window] : [];
    });
};

const findOutermostMenu = (widget: Gtk.Widget | null): Gtk.PopoverMenu | null => {
    let menu: Gtk.PopoverMenu | null = null;

    for (let parent = widget; parent !== null; parent = parent.getParent()) {
        menu = parent instanceof Gtk.PopoverMenu ? parent : menu;
    }

    return menu;
};

const findMenuHost = (model: Gio.MenuModel): MenuHost => {
    const models: Gio.MenuModel[] = [];
    let node: ParentNode | null = elementNodes.get(model) ?? null;

    while (
        node !== null &&
        (node.kind !== ELEMENT_KIND || node.object instanceof Gio.MenuModel || node.object instanceof Gio.MenuItem)
    ) {
        if (node.kind === ELEMENT_KIND && node.object instanceof Gio.MenuModel) {
            models.push(node.object);
        }

        node = node.parent;
    }

    return { host: node?.object ?? null, models };
};

const findMenus = (widget: Gtk.Widget): Gtk.PopoverMenu[] => {
    const menus = getMenus(widget);

    if (menus.length > 0) {
        return menus;
    }

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        menus.push(...findMenus(child));
    }

    return menus;
};

const countPages = ({ isNested, names }: ShownMenu, added: readonly unknown[], step: number): void => {
    for (const name of isNested ? [] : added) {
        names.set(name, (names.get(name) ?? 0) + step);
    }
};

const addShownItem = (shown: ShownMenu, model: Gio.MenuModel, index: number): void => {
    const submenu = model.getItemLink(index, Gio.MENU_LINK_SUBMENU);
    const linked = submenu ?? model.getItemLink(index, Gio.MENU_LINK_SECTION);

    if (linked === null || (shown.isNested && submenu !== null)) {
        return;
    }

    if (submenu !== null) {
        countPages(shown, [getItemLabel(model, index) ?? FIRST_PAGE], 1);
    }

    addShownModel(shown, linked);
};

const addShownModel = (shown: ShownMenu, model: Gio.MenuModel): void => {
    shown.models.add(model);

    for (const index of itemRange(0, model.getNItems())) {
        addShownItem(shown, model, index);
    }
};

const getShownMenu = (menu: Gtk.PopoverMenu): ShownMenu => {
    const model = menu.getMenuModel();

    const shown: ShownMenu = {
        menu,
        model,
        topmost: getTopmost(menu),
        isNested: isNesting(menu),
        models: new Set(),
        names: new Map(),
    };

    if (model !== null) {
        addShownModel(shown, model);
    }

    return shown;
};

const getLeadingMenus = (
    menu: Gtk.PopoverMenu,
    isLeading: (submenu: Gio.MenuModel | null) => boolean,
): Gtk.PopoverMenu[] => {
    if (emptiedMenus.has(menu)) {
        return [];
    }

    const nested = nestedEntries
        .getOrInsertComputed(menu, getNestedEntries)
        .filter(({ submenu }) => isLeading(submenu))
        .flatMap((entry) => getLeadingMenus(entry.menu, isLeading));

    return [menu, ...nested];
};

const isSharedName = ({ isNested, names }: ShownMenu, name: unknown): boolean =>
    name === FIRST_PAGE || (!isNested && (names.get(name) ?? 0) > 1);

const findShownMenus = (menu: MenuHost, models: readonly Gio.MenuModel[]): ShownMenu[] => {
    const hosts = menu.host instanceof Gtk.Widget ? [menu.host] : [];
    const isShownElsewhere = hosts.length === 0 || models.some((model) => !elementNodes.has(model));
    const leading = new Set<Gio.MenuModel | null>([...menu.models, ...models]);

    return [...hosts, ...(isShownElsewhere ? getWindows() : [])]
        .flatMap((widget) => hostMenus.getOrInsertComputed(widget, findMenus))
        .flatMap((shown) => getLeadingMenus(shown, (submenu) => isShownElsewhere || leading.has(submenu)))
        .map((shown) => shownMenus.getOrInsertComputed(shown, getShownMenu));
};

const emptyShownMenu = (shown: ShownMenu): void => {
    if (!emptiedMenus.has(shown.menu)) {
        closeSubmenus(shown.menu);
        emptiedMenus.set(shown.menu, shown);

        applyWrite("menuModel", () => {
            emptyMenus([shown.menu]);
        });
    }
};

const insertMenuEntry = (model: Gio.Menu, index: number, item: Gio.MenuItem): void => {
    model.insertItem(index, item);

    for (const shown of shownMenus.values()) {
        if (shown.models.has(model)) {
            addShownItem(shown, model, index);
        }
    }

    if (nestedEntries.size > 0 && getPageNames(model, index).includes(FIRST_PAGE)) {
        nestedEntries.clear();
    }
};

const removeAnnouncing = (model: Gio.Menu, index: number, nestedModels: readonly Gio.MenuModel[]): void => {
    for (const nested of nestedModels) {
        nested.itemsChanged(0, nested.getNItems(), 0);
    }

    model.remove(index);

    for (const nested of nestedModels) {
        nested.itemsChanged(0, 0, nested.getNItems());
    }
};

const removeMenuEntry = (model: Gio.Menu, index: number, menuHost: MenuHost, hasCustomItem: boolean): void => {
    const removed = [...new Set(nestedMenuModels(model, index))];
    const announced = removed.filter(hasSubmenuEntry);
    const names = getPageNames(model, index);
    const isPlain = names.length === 0 && !hasCustomItem;
    const shown = isPlain ? [] : findShownMenus(menuHost, removed);

    const emptied = shown.filter(
        (menu) =>
            (menu.model !== null && removed.includes(menu.model)) ||
            ([model, ...removed].some((changed) => menu.models.has(changed)) &&
                (hasCustomItem || names.some((name) => isSharedName(menu, name)))),
    );

    const menus = emptied.map(({ menu }) => menu);
    const focused = getWindows().map((window) => window.getFocus());

    const open = [...focused, ...getMenus(menuHost.host)]
        .map(findOutermostMenu)
        .filter((menu) => menu?.getMapped() === true);

    for (const menu of new Set([...open, ...menus.map(findOutermostMenu)])) {
        if (menu === null) {
            continue;
        }

        notedPlaces.getOrInsertComputed(menu, getPlace);

        if (!isPlain) {
            closeChangedSubmenus(menu, removed, menus);
        }
    }

    for (const menu of emptied) {
        emptyShownMenu(menu);
    }

    removeAnnouncing(model, index, announced);

    for (const menu of shown.filter(({ models }) => models.has(model))) {
        countPages(menu, names, -1);
    }
};

const queueRefill = (object: GObject.Object, work: () => void): void => {
    refillWork.set(object, work);
};

const didQueueRefill = (object: GObject.Object, work: () => void): boolean => {
    if (!getMenus(object).some((menu) => emptiedMenus.has(menu))) {
        return false;
    }

    queueRefill(object, work);

    return true;
};

const releaseMenus = (object: GObject.Object): void => {
    const menus = getMenus(object);

    for (const menu of menus) {
        emptiedMenus.delete(menu);
    }

    emptyMenus(menus);
};

const findNotedPage = (menu: Gtk.PopoverMenu, { path }: MenuPlace): Gtk.Widget | null => {
    const pages = findPages(menu);

    if (pages === null || path.length === 0) {
        return pages?.getChildByName(FIRST_PAGE) ?? null;
    }

    return getOpenedPages(menu, pages, path)[path.length - 1]?.page ?? null;
};

const flushMenus = (): void => {
    const emptied = [...emptiedMenus.values()];
    const work = [...refillWork.values()];
    openMenus.clear();
    hostMenus.clear();
    nestedEntries.clear();
    shownMenus.clear();
    emptiedMenus.clear();
    refillWork.clear();

    applyWrite("menuModel", () => {
        for (const { menu, model, topmost } of emptied) {
            if (getTopmost(menu) === topmost) {
                menu.setMenuModel(model);
            }
        }
    });

    for (const refill of work) {
        refill();
    }

    for (const [menu, place] of notedPlaces) {
        if (menu.getMapped() === place.isMapped) {
            goBack(menu, place);
            place.page = findNotedPage(menu, place) ?? place.page;
        }
    }
};

const forgetPlaces = (): void => {
    notedPlaces.clear();
};

export {
    didQueueRefill,
    queueRefill,
    emptyMenus,
    findMenuHost,
    flushMenus,
    forgetPlaces,
    getMenus,
    insertMenuEntry,
    itemRange,
    keepingMenuPlace,
    keepingPlaces,
    linkedMenuModels,
    MENU_LINKS,
    releaseMenus,
    removeMenuEntry,
};
