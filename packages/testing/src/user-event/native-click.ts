import * as Gtk from "@gtkx/gi/gtk";
import { getWidgetTypeName } from "../widget-getters.js";
import { applyHeaderClick } from "./column-header-click.js";
import { applyTabClick, isNotebookTab } from "./notebook-tab-click.js";
import { applyTabViewClick, isTabViewTab } from "./tab-view-click.js";

type NativeClick = (widget: Gtk.Widget) => void;

const COLUMN_ROW_TYPE_NAME = "GtkColumnViewRowWidget";
const LIST_ITEM_TYPE_NAME = "GtkListItemWidget";
const ROW_TYPE_NAMES: Set<string> = new Set([COLUMN_ROW_TYPE_NAME, LIST_ITEM_TYPE_NAME]);
const CELL_TYPE_NAME = "GtkColumnViewCellWidget";
const TITLE_TYPE_NAME = "GtkColumnViewTitle";
const POPOVER_BIN_TYPE_NAME = "GtkPopoverBin";
const TOGGLE_EXPAND_ACTION = "listitem.toggle-expand";

const isHeaderRow = (widget: Gtk.Widget): boolean =>
    getWidgetTypeName(widget) === COLUMN_ROW_TYPE_NAME && widget.getParent() instanceof Gtk.ColumnView;

/**
 * A list item widget outside a list view, such as the one showing a drop-down's selection, is neither selectable nor
 * activatable, so GTK denies its click gesture and the press reaches its ancestors.
 */
const isDetachedListItem = (widget: Gtk.Widget): boolean =>
    getWidgetTypeName(widget) === LIST_ITEM_TYPE_NAME && !(widget.getParent() instanceof Gtk.ListBase);

/** A popover bin that handles input opens its menu on a secondary press, and GTK denies its click gesture a primary one. */
const isPopoverBin = (widget: Gtk.Widget): boolean => getWidgetTypeName(widget) === POPOVER_BIN_TYPE_NAME;

const isClickTransparent = (widget: Gtk.Widget): boolean =>
    getWidgetTypeName(widget) === CELL_TYPE_NAME ||
    isHeaderRow(widget) ||
    isDetachedListItem(widget) ||
    isPopoverBin(widget);

const isExpanderToggling = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.TreeExpander && widget.getListRow()?.isExpandable() === true && !widget.getHideExpander();

const isColumnHeader = (widget: Gtk.Widget): boolean => getWidgetTypeName(widget) === TITLE_TYPE_NAME;
const isFactoryRow = (widget: Gtk.Widget): boolean => ROW_TYPE_NAMES.has(getWidgetTypeName(widget) ?? "");

/** Whether the widget is a tab of a notebook or a tab view, whose press GTK passes on to the ancestors. */
const isTab = (widget: Gtk.Widget): boolean => isNotebookTab(widget) || isTabViewTab(widget);

const toggleExpander = (widget: Gtk.Widget): void => {
    widget.activateAction(TOGGLE_EXPAND_ACTION, null);
};

const nativeClickFor = (widget: Gtk.Widget, isClicked: boolean): NativeClick | null => {
    if (isClicked && isExpanderToggling(widget)) {
        return toggleExpander;
    }

    if (isColumnHeader(widget)) {
        return applyHeaderClick;
    }

    if (isNotebookTab(widget)) {
        return applyTabClick;
    }

    return isTabViewTab(widget) ? applyTabViewClick : null;
};

export { isClickTransparent, isColumnHeader, isFactoryRow, isTab, type NativeClick, nativeClickFor };
