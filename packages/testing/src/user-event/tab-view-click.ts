import type * as Gtk from "@gtkx/gi/gtk";
import * as Adw from "@gtkx/gi/adw";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { ancestorFor } from "../traversal.js";
import { getWidgetTypeName } from "../widget-getters.js";

type TabViewTab = { view: Adw.TabView; page: Adw.TabPage; isThumbnail: boolean };

const TAB_TYPE_NAME = "AdwTab";
const THUMBNAIL_TYPE_NAME = "AdwTabThumbnail";

const tabViewTabFor = (widget: Gtk.Widget): TabViewTab | null => {
    const type = getWidgetTypeName(widget);

    if (type !== TAB_TYPE_NAME && type !== THUMBNAIL_TYPE_NAME) {
        return null;
    }

    const view = getObjectProperty(widget, "view");
    const page = getObjectProperty(widget, "page");

    return view instanceof Adw.TabView && page instanceof Adw.TabPage
        ? { view, page, isThumbnail: type === THUMBNAIL_TYPE_NAME }
        : null;
};

const isTabViewTab = (widget: Gtk.Widget): boolean => tabViewTabFor(widget) !== null;

const hasVisibleTabFocus = (tab: Gtk.Widget): boolean => {
    const focus = tab.getRoot()?.getFocus() ?? null;

    return (
        focus !== null &&
        focus.hasVisibleFocus() &&
        isTabViewTab(focus) &&
        ancestorFor(focus, Adw.TabBar) === ancestorFor(tab, Adw.TabBar)
    );
};

const applyTabViewClick = (widget: Gtk.Widget): void => {
    const tab = tabViewTabFor(widget);

    if (tab === null) {
        return;
    }

    if (tab.isThumbnail) {
        tab.view.setSelectedPage(tab.page);
        ancestorFor(widget, Adw.TabOverview)?.setOpen(false);

        return;
    }

    const focused = tab.page.getSelected() || hasVisibleTabFocus(widget) ? widget : tab.page.getChild();
    tab.view.setSelectedPage(tab.page);
    focused.grabFocus();
};

export { applyTabViewClick, isTabViewTab, tabViewTabFor };
