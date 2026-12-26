import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import type * as GObject from "@gtkx/gi/gobject";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { getTypeName } from "../utils/dismissal.js";
import { focusWithin, regrabFocus } from "./focus.js";
import { ELEMENT_KIND, elementNodes, type ParentNode } from "./node.js";
import { applyWrite } from "./signals.js";

/** An entry of a menu, and the model of the submenu it opens. */
type MenuEntry = { label: unknown; submenu: Gio.MenuModel | null };

/** A submenu the user is in, and the others that the menu around it opens. */
type OpenSubmenu = MenuEntry & { others: (Gio.MenuModel | null)[] };

/** An entry of a nested menu, with the menu it opens. */
type NestedEntry = MenuEntry & { entry: Gtk.Widget; menu: Gtk.PopoverMenu };

type OpenEntry = NestedEntry & OpenSubmenu;

/**
 * Where the user is in a popover menu: the submenus that lead to the page it shows, that page, and the nested submenus
 * that are open, each from the outermost one.
 */
type MenuPlace = {
    path: OpenSubmenu[];
    page: Gtk.Widget | null;
    open: OpenEntry[];
    isMapped: boolean;
    hasFocus: boolean;
};

/** A menu that is open, and its entry whose nested menu is open. */
type OpenMenu = { menu: Gtk.PopoverMenu; opened: OpenEntry | null };

/** An entry of a sliding menu, and the page it opens. */
type PageEntry = { entry: Gtk.Widget; page: Gtk.Widget };

/**
 * A menu before its entries change, with the widget it is in. `models` are those it has the entries of, and `names`
 * counts its pages by their names, which only a sliding menu has.
 */
type ShownMenu = {
    menu: Gtk.PopoverMenu;
    model: Gio.MenuModel | null;
    topmost: Gtk.Widget;
    isNested: boolean;
    models: Set<Gio.MenuModel>;
    names: Map<unknown, number>;
};

/** The object that shows a rendered menu, and the models from that menu to the outermost one. */
type MenuHost = { host: GObject.Object | null; models: Gio.MenuModel[] };

const FIRST_PAGE = "main";
const MENU_LINKS: readonly string[] = [Gio.MENU_LINK_SECTION, Gio.MENU_LINK_SUBMENU];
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

/** The models at any depth below the entry at `index` of `model`, each after those below it. */
const nestedMenuModels = (model: Gio.MenuModel, index: number): Gio.MenuModel[] =>
    linkedMenuModels(model, index).flatMap((linked) => [
        ...itemRange(0, linked.getNItems()).flatMap((entry) => nestedMenuModels(linked, entry)),
        linked,
    ]);

const hasSubmenuEntry = (model: Gio.MenuModel): boolean =>
    itemRange(0, model.getNItems()).some((index) => model.getItemLink(index, Gio.MENU_LINK_SUBMENU) !== null);

const getItemLabel = (model: Gio.MenuModel, index: number): unknown =>
    model.getItemAttributeValue(index, Gio.MENU_ATTRIBUTE_LABEL, null)?.getString()[0] ?? null;

/** The entries of `model` and of its sections, in their order. */
const getMenuEntries = (model: Gio.MenuModel): MenuEntry[] =>
    itemRange(0, model.getNItems()).flatMap((index) => {
        const submenu = model.getItemLink(index, Gio.MENU_LINK_SUBMENU);
        const section = submenu === null ? model.getItemLink(index, Gio.MENU_LINK_SECTION) : null;

        return section === null ? [{ label: getItemLabel(model, index), submenu }] : getMenuEntries(section);
    });

/** Whether a menu that shows `model` has an entry that opens a submenu. */
const opensSubmenus = (model: Gio.MenuModel): boolean =>
    itemRange(0, model.getNItems()).some((index) => {
        const section = model.getItemLink(index, Gio.MENU_LINK_SECTION);

        return model.getItemLink(index, Gio.MENU_LINK_SUBMENU) !== null || (section !== null && opensSubmenus(section));
    });

/**
 * The names GTK looks up the pages of the submenus at any depth of the item at `index` of `model` by, which are their
 * labels. It finds the first page for a submenu without a label.
 */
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

/** The entry of `entries` that opens the noted submenu, or a new one with its label. */
const findReturnedEntry = <T extends MenuEntry>(entries: readonly T[], noted: OpenSubmenu): T | undefined =>
    entries.find(({ submenu }) => submenu === noted.submenu) ??
    entries.find(({ label, submenu }) => submenu !== null && label === noted.label && !noted.others.includes(submenu));

/** The submenus that lead to each page `name` of a menu that shows `model`. */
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

/** The entries below `widget`, without those of its nested menus. */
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

/** The menus nested in `menu` at any depth. */
const getNestedMenus = (menu: Gtk.PopoverMenu): Gtk.PopoverMenu[] =>
    getNestedEntries(menu).flatMap(({ menu: nested }) => [nested, ...getNestedMenus(nested)]);

/** The popover menus that hold the entries of `object`: itself, or those that a menu bar or a button opens. */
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

/** The entries whose nested menus are open in `menu`, from the outermost one. */
const getOpenEntries = (menu: Gtk.PopoverMenu): OpenEntry[] => {
    const entries = menu.getMapped() ? (nestedEntries.get(menu) ?? getNestedEntries(menu)) : [];
    const open = entries.find((entry) => entry.menu.getMapped());

    return open === undefined ? [] : [{ ...open, ...noteSubmenu(open, entries) }, ...getOpenEntries(open.menu)];
};

/**
 * Closes the nested menus open in `menu`, and gives the focus back to the widget that had it.
 *
 * TODO: GTK 4.22 keeps a nested menu as the open one of `menu` when it is hidden or its entry is removed, until the
 * Left key or another entry closes it, and a `popdown` closes the menus around it too. This therefore hides the nested
 * menus and moves the focus as that key does. Remove once a GTK release keeps no such menu and GTKX requires it.
 */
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

/** The menus open in `menu`, from `menu` itself. */
const getOpenMenus = (menu: Gtk.PopoverMenu): OpenMenu[] => {
    const open = getOpenEntries(menu);

    return [menu, ...open.map((entry) => entry.menu)].map((shown, index) => ({
        menu: shown,
        opened: open[index] ?? null,
    }));
};

/** Closes the nested menu open in `menu`, at any depth, that is one of `emptied` or whose entry goes away with `models`. */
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

/** Whether `page` shows the entries of `model`. GTK does not tell, so this adds an entry to `model` for the moment. */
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

/** The submenus that lead to the page that `menu` shows, or none for its first page and one it cannot tell apart. */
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

const getPlace = (menu: Gtk.PopoverMenu): MenuPlace => {
    const pages = findPages(menu);

    return {
        path: pages === null ? [] : getPagePath(menu, pages),
        page: pages?.getVisibleChild() ?? null,
        open: getOpenEntries(menu),
        isMapped: menu.getMapped(),
        hasFocus: (menu.getStateFlags() & Gtk.StateFlags.FOCUS_WITHIN) !== 0,
    };
};

/** The pages of the submenus with `label`, without the first page of the menu. */
const getSubmenuPages = (pages: Gtk.Stack, label: unknown): Gtk.Widget[] => {
    const named: Gtk.Widget[] = [];

    for (let page = pages.getFirstChild()?.getNextSibling() ?? null; page !== null; page = page.getNextSibling()) {
        if (pages.getPage(page).getName() === label) {
            named.push(page);
        }
    }

    return named;
};

/** The entries and pages that lead along `path`, as far as `menu` still has them. */
const getPageEntries = (menu: Gtk.PopoverMenu, pages: Gtk.Stack, path: readonly OpenSubmenu[]): PageEntry[] => {
    const found: PageEntry[] = [];
    let model = menu.getMenuModel();
    let page = pages.getChildByName(FIRST_PAGE);

    for (const noted of path) {
        const entries = model === null ? [] : getMenuEntries(model);
        const returned = findReturnedEntry(entries, noted);

        if (returned === undefined || page === null) {
            break;
        }

        const title = page.getFirstChild();
        const position = entries.filter(({ label }) => label === returned.label).indexOf(returned);
        const entry = getEntries(page).filter(
            (candidate) => candidate !== title && getEntryProperty(candidate, "text") === returned.label,
        )[position];
        const named = getSubmenuPages(pages, returned.label);
        page = named.find((candidate) => named.length === 1 || isPageOf(candidate, returned.submenu)) ?? null;
        model = returned.submenu;

        if (entry === undefined || page === null) {
            break;
        }

        found.push({ entry, page });
    }

    return found;
};

/**
 * Opens `page` from `entry`, as the user does, which tells the page the entry it goes back to.
 *
 * TODO: GTK 4.22 opens the first page with the name that the entry has. The pages before `page` with the same name
 * therefore have none for the moment. Remove once a GTK release opens the page of the entry and GTKX requires it.
 */
const openPage = (pages: Gtk.Stack, { entry, page }: PageEntry): void => {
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

/** Shows the last page of the path of `place` that `menu` still has, unless it shows the noted page already. */
const goBackToPage = (menu: Gtk.PopoverMenu, { path, page, hasFocus }: MenuPlace): void => {
    const pages = findPages(menu);

    if (pages === null || pages.getVisibleChild() === page) {
        return;
    }

    const entries = getPageEntries(menu, pages, path);

    if (hasFocus && entries.length > 0) {
        for (const entry of entries) {
            openPage(pages, entry);
        }

        return;
    }

    const last = entries.at(-1)?.page ?? pages.getChildByName(FIRST_PAGE);

    if (last !== null) {
        pages.setVisibleChild(last);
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

    for (const noted of place.open) {
        const returned: NestedEntry | undefined =
            parent === null ? undefined : findReturnedEntry(getNestedEntries(parent), noted);
        parent = returned?.menu ?? null;

        if (parent?.getMapped() === false) {
            returned?.entry.activate();
        }
    }
};

const getTopmost = (widget: Gtk.Widget): Gtk.Widget => {
    let topmost = widget;

    for (let parent = widget.getParent(); parent !== null; parent = parent.getParent()) {
        topmost = parent;
    }

    return topmost;
};

/**
 * Has `menus` and the menus nested in them show no entries. One that goes away stays alive until JavaScript lets go of it,
 * and would follow the changes of its model until then.
 */
const emptyMenus = (menus: readonly Gtk.PopoverMenu[]): void => {
    const empty = new Gio.Menu();

    for (const menu of [...menus.flatMap(getNestedMenus), ...menus]) {
        menu.setMenuModel(empty);
    }
};

/** Runs `rebuild`, which makes the pages of `menus` anew, and goes back to where the user was in each. */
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

/**
 * Runs `write`, which sets the prop `name` of `object`. It keeps the place of the user in a menu that this rebuilds, and
 * empties the menus that others replace. A `visibleSubmenu` prop is the place of the user from then on.
 */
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

/** The outermost popover menu that `widget` is in, or is itself. */
const findOutermostMenu = (widget: Gtk.Widget | null): Gtk.PopoverMenu | null => {
    let menu: Gtk.PopoverMenu | null = null;

    for (let parent = widget; parent !== null; parent = parent.getParent()) {
        menu = parent instanceof Gtk.PopoverMenu ? parent : menu;
    }

    return menu;
};

/** Finds the element that shows the rendered `model` as its menu, at any depth. */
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

/** The menus in `widget`, without those nested in them. */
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

/** Adds the item at `index` of `model`, one of the models of `shown`, to its models and to the names of its pages. */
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

/** `menu` and the menus nested in it that open from a submenu for which `isLeading` holds, without the empty ones. */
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

/** Whether GTK finds another page than its own for a submenu that leaves `shown`, one of whose pages has `name`. */
const isSharedName = ({ isNested, names }: ShownMenu, name: unknown): boolean =>
    name === FIRST_PAGE || (!isNested && (names.get(name) ?? 0) > 1);

/**
 * The menus that show an entry which leaves `menu` with `models`: those of the host. Without a widget as the host, and
 * for a model that the application made, any window may have such a menu. A commit searches each widget once.
 */
const findShownMenus = (menu: MenuHost, models: readonly Gio.MenuModel[]): ShownMenu[] => {
    const hosts = menu.host instanceof Gtk.Widget ? [menu.host] : [];
    const isShownElsewhere = hosts.length === 0 || models.some((model) => !elementNodes.has(model));
    const leading = new Set<Gio.MenuModel | null>([...menu.models, ...models]);

    return [...hosts, ...(isShownElsewhere ? getWindows() : [])]
        .flatMap((widget) => hostMenus.getOrInsertComputed(widget, findMenus))
        .flatMap((shown) => getLeadingMenus(shown, (submenu) => isShownElsewhere || leading.has(submenu)))
        .map((shown) => shownMenus.getOrInsertComputed(shown, getShownMenu));
};

/** Empties the menu of `shown` until {@link flushMenus}, so that it hears no further change of its entries. */
const emptyShownMenu = (shown: ShownMenu): void => {
    if (!emptiedMenus.has(shown.menu)) {
        closeSubmenus(shown.menu);
        emptiedMenus.set(shown.menu, shown);
        applyWrite("menuModel", () => {
            emptyMenus([shown.menu]);
        });
    }
};

/** Inserts `item` at `index` of the rendered `model`. */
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

/**
 * Notes where the user is in the open menus, and removes the entry at `index` of `model`, which `menuHost` shows. The
 * nested menus that go with the entry close first.
 *
 * TODO: GTK 4.22 removes the page of a submenu only together with its own entry, so the pages below a removed section,
 * or below the entry of an outer submenu, stay in the menu. Each model below the entry therefore announces that its
 * entries are gone, from the innermost one, and announces them again for any other menu that shows it. Remove once a
 * GTK release removes those pages and GTKX requires it.
 *
 * TODO: GTK 4.22 looks up the page of a removed submenu by its label, and removes the first page with that name. That is
 * another page, or the one that holds the entry, when two submenus have the same label or one has the name of the first
 * page. A nested menu that left with its entry does so too, until JavaScript lets go of it, and a menu that loses a
 * `custom` entry cannot show that entry again. Such a menu therefore has no entries until the commit ends. Remove once a
 * GTK release does neither and GTKX requires it.
 */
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

    for (const nested of announced) {
        nested.itemsChanged(0, nested.getNItems(), 0);
    }

    model.remove(index);

    for (const nested of announced) {
        nested.itemsChanged(0, 0, nested.getNItems());
    }

    for (const menu of shown.filter(({ models }) => models.has(model))) {
        countPages(menu, names, -1);
    }
};

/** Queues `work` for when the menus of `object` have their entries again, and returns `false` if none is empty. */
const didQueueRefill = (object: GObject.Object, work: () => void): boolean => {
    if (!getMenus(object).some((menu) => emptiedMenus.has(menu))) {
        return false;
    }

    refillWork.set(object, work);

    return true;
};

/** Takes the entries out of the menus of `object`, which React removes. */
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

    return getPageEntries(menu, pages, path)[path.length - 1]?.page ?? null;
};

/**
 * Gives the menus that the commit emptied their entries again, unless they went away, and goes back to the noted places,
 * or as near to them as the entries that the menus have now lead. It runs at the end of the commit, and before the
 * commit writes a prop of a menu.
 */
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
