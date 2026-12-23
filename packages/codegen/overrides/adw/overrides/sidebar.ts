import { initializeWrapper } from "@gtkx/runtime/internal";
import { ListBox, ListBoxRow, type Widget } from "@gtkx/gi/gtk";
import { PreferencesGroup, Sidebar, SidebarItem, SidebarMode, SidebarSection } from "../adw.js";

type ModeState = { views: WeakRef<Widget>[] };
type ViewParts = { groups: PreferencesGroup[]; lists: ListBox[]; rows: ListBoxRow[] };

const widgetChildren = (widget: Widget): Widget[] => {
    const children: Widget[] = [];

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        children.push(child);
    }

    return children;
};

const collectViewPart = (parts: ViewParts, widget: Widget): void => {
    if (widget instanceof PreferencesGroup) {
        parts.groups.push(widget);
    }

    if (widget instanceof ListBox) {
        parts.lists.push(widget);
    }

    if (widget instanceof ListBoxRow) {
        parts.rows.push(widget);
    }
};

const viewParts = (view: Widget): ViewParts => {
    const parts: ViewParts = { groups: [], lists: [], rows: [] };
    const pending = [view];

    for (let widget = pending.pop(); widget !== undefined; widget = pending.pop()) {
        collectViewPart(parts, widget);
        pending.push(...widgetChildren(widget));
    }

    return parts;
};

const disposeDetachedView = (view: Widget): void => {
    if (view.getParent() !== null) {
        return;
    }

    const parts = viewParts(view);

    for (const container of [...parts.groups, ...parts.lists]) {
        container.bindModel(null, null);
    }

    for (const row of parts.rows) {
        if (row.getParent() === null) {
            row.runDispose();
        }
    }
};

const sidebarViews = (sidebar: Sidebar): Widget[] => {
    const placeholder = sidebar.getPlaceholder();

    return widgetChildren(sidebar).filter((child) => child !== placeholder);
};

const changedMode =
    (receiver: WeakRef<Sidebar>, state: ModeState): (() => void) =>
    () => {
        const sidebar = receiver.deref();

        if (sidebar === undefined) {
            return;
        }

        const previous = state.views;
        state.views = sidebarViews(sidebar).map((view) => new WeakRef(view));

        for (const reference of previous) {
            const view = reference.deref();

            if (view !== undefined) {
                disposeDetachedView(view);
            }
        }
    };

/* libadwaita leaves the views retired by a Sidebar mode change connected to their models, so a retained
 * row can claim suffixes meant for the new view. Detach and dispose retired views on mode changes.
 */
Object.defineProperty(Sidebar.prototype, initializeWrapper, {
    value: function (this: Sidebar): void {
        const state: ModeState = { views: sidebarViews(this).map((view) => new WeakRef(view)) };
        this.on("notify::mode", changedMode(new WeakRef(this), state));
    },
});

const findLists = (widget: Widget): ListBox[] =>
    widget instanceof ListBox ? [widget] : widgetChildren(widget).flatMap(findLists);

const findRow = (sidebar: Sidebar, item: SidebarItem): ListBoxRow | null => {
    if (sidebar.getFilter() !== null) {
        return item.getSuffix()?.getAncestor(ListBoxRow) ?? null;
    }

    const lists = sidebarViews(sidebar).flatMap(findLists);

    if (sidebar.getMode() === SidebarMode.SIDEBAR) {
        return lists[0]?.getRowAtIndex(item.getIndex()) ?? null;
    }

    const sectionIndex = [...sidebar.getSections()].findIndex((section) => section === item.getSection());

    return lists[sectionIndex]?.getRowAtIndex(item.getSectionIndex()) ?? null;
};

const retireRows = (sidebar: Sidebar | null, items: SidebarItem[], remove: () => void): void => {
    const rows = sidebar === null ? [] : items.map((item) => findRow(sidebar, item));
    remove();

    for (const row of rows) {
        if (row?.getParent() === null) {
            row.runDispose();
        }
    }

    for (const item of items) {
        item.getSuffix()?.unparent();
    }
};

const sidebarMethods: { remove: Sidebar["remove"] } = Sidebar.prototype;
const sectionMethods: { remove: SidebarSection["remove"] } = SidebarSection.prototype;
const { remove: removeSection } = sidebarMethods;
const { remove: removeItem } = sectionMethods;

/* TODO: libadwaita 1.9 leaves the row of a removed item connected to the item and in charge of its suffix. The window
 * holds that row while it has the focus and JavaScript while it has a wrapper, so when the item is added again, the
 * retired row keeps the suffix or takes the next one, and the new row stays without. Only the rows of removed items are
 * looked up here, as a wrapper would keep any other row from giving up its suffix when a filter hides its item. Remove
 * these overrides once a libadwaita release that GTKX requires disconnects the row of a removed item and takes the
 * suffix out of it.
 * https://github.com/gtkx-org/gtkx/issues/2443
 */
Sidebar.prototype.remove = function (section: SidebarSection): void {
    const items = [...section.getItems()].filter((item) => item instanceof SidebarItem);

    retireRows(this, items, () => {
        removeSection.call(this, section);
    });
};
SidebarSection.prototype.remove = function (item: SidebarItem): void {
    retireRows(this.getSidebar(), [item], () => {
        removeItem.call(this, item);
    });
};
