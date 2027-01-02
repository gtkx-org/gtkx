import type { ListModel } from "@gtkx/gi/gio";
import { ConnectFlags } from "@gtkx/gi/gobject";
import { ListBox, type Widget } from "@gtkx/gi/gtk";
import {
    clearBeforeDispose,
    connectNativeSignal,
    getHandle,
    initializeWrapper,
    isNativeHandleAlive,
    keepWrapper,
    resolveFunction,
    resolveType,
    t,
} from "@gtkx/runtime/internal";
import { keepFollowed, keepModelOwner } from "../../gtk/overrides/pages.js";
import { Sidebar, type SidebarItem, SidebarSection } from "../adw.js";

type WatchedLists = Map<ListBox, ListModel>;

const sidebarChildren: WeakMap<Sidebar, ListModel> = new WeakMap();
const sidebarType = resolveType("libadwaita-1.so.0", "adw_sidebar_get_type");

const getData = t.fn("libgobject-2.0.so.0", "g_object_get_data", () => ({
    args: [{ type: t.object("borrowed", undefined, "GObject"), isRequired: true }, { type: t.string("borrowed") }],
    returns: t.object("borrowed"),
}));

const findRowItem = (row: Widget): SidebarItem | null => getData(row, "-adw-sidebar-item") as SidebarItem | null;

const widgetChildren = (widget: Widget): Widget[] => {
    const children: Widget[] = [];

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        children.push(child);
    }

    return children;
};

const findLists = (widget: Widget): ListBox[] =>
    widget instanceof ListBox ? [widget] : widgetChildren(widget).flatMap(findLists);

const sidebarLists = (sidebar: Sidebar): ListBox[] => {
    const placeholder = sidebar.getPlaceholder();

    return widgetChildren(sidebar)
        .filter((child) => child !== placeholder)
        .flatMap(findLists);
};

const retireRow = (row: Widget): void => {
    const item = findRowItem(row);

    if (item === null || row.getParent() !== null) {
        return;
    }

    const suffix = item.getSuffix();

    if (suffix?.isAncestor(row)) {
        suffix.unparent();
    }

    row.runDispose();
};

const watchRows = (list: ListBox): ListModel => {
    const rows = widgetChildren(list);

    return list.observeChildren().on("items-changed", (position, removed, added) => {
        const children = list.observeChildren();
        const inserted = Array.from({ length: added }, (_, index) => children.getItem(position + index) as Widget);

        for (const row of rows.splice(position, removed, ...inserted)) {
            retireRow(row);
        }
    });
};

const emptyList = (list: ListBox): void => {
    if (isNativeHandleAlive(getHandle(list))) {
        list.bindModel(null, null);
    }
};

const watchLists = (watched: WatchedLists, lists: ListBox[]): void => {
    for (const list of watched.keys()) {
        if (!lists.includes(list)) {
            emptyList(list);
            watched.delete(list);
        }
    }

    for (const list of lists) {
        watched.getOrInsertComputed(list, watchRows);
    }
};

/* TODO: libadwaita 1.9 leaves a row connected to its item and section, and in charge of the item's suffix, after the row
 * has left its list or the list has left the sidebar. The window holds the row while it has the focus, and JavaScript
 * while it has a wrapper, so the row keeps the suffix when its item is shown again and goes on following the menu of its
 * section. Take the suffix out of every row that leaves its list and dispose the row, and empty every list that leaves
 * the sidebar. This starts when the sidebar gets its wrapper, so a section that a builder created asks for its sidebar.
 * Remove once a libadwaita release that GTKX requires disconnects such rows and takes the suffix out.
 * https://github.com/gtkx-org/gtkx/issues/2443
 */
Object.defineProperty(Sidebar.prototype, initializeWrapper, {
    value: function (this: Sidebar): void {
        const receiver = new WeakRef(this);
        const watched: WatchedLists = new Map();

        const update = (): void => {
            const sidebar = receiver.deref();

            if (sidebar !== undefined) {
                watchLists(watched, sidebarLists(sidebar));
            }
        };

        update();
        keepWrapper(this);
        sidebarChildren.set(this, this.observeChildren().on("items-changed", update));
        this.getSections().on("items-changed", update, true);

        connectNativeSignal(
            this,
            "destroy",
            () => {
                watchLists(watched, []);
            },
            ConnectFlags.DEFAULT,
        );
    },
});

Object.defineProperty(SidebarSection.prototype, initializeWrapper, {
    value: function (this: SidebarSection): void {
        this.getSidebar();
    },
});

keepModelOwner(SidebarSection.prototype, "getItems", "items", keepFollowed);

/* TODO: A sidebar of libadwaita 1.9 reports its sections as removed when it goes away, while its model still has them,
 * which ends the app if a list shows that model. Remove the sections first. Remove once GTKX requires Glitter 50.48, or a
 * libadwaita release whose sidebar empties the model before it reports the removal.
 * https://github.com/gtkx-org/gtkx/issues/4219
 */
if (sidebarType !== 0n) {
    clearBeforeDispose(sidebarType, resolveFunction("libadwaita-1.so.0", "adw_sidebar_remove_all"));
}
