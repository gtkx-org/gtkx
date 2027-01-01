import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { onceSignal } from "@gtkx/runtime";
import { keepingSelection } from "../utils/kept-selection.js";
import { isShown, moveCursorTo } from "../utils/list-box-cursor.js";
import { type AnyNode, elementNodes, nodeObject, PROP_KIND, TEXT_KIND } from "./node.js";
import { isWithinHiddenActivity } from "./on-screen.js";

type ReleasedPath = { path: readonly Gtk.Widget[]; next: Gtk.Widget };

const startedOffScreen: Set<Gtk.EditableLabel> = new Set();
const emptiedLists: Set<Gtk.ListBox> = new Set();
const releasedFocuses: WeakMap<Gtk.Widget, Gtk.Widget> = new WeakMap();
const releasedPaths: Map<Gtk.Root, ReleasedPath> = new Map();

const removedWidgets = (node: AnyNode): Gtk.Widget[] => {
    if (node.kind === TEXT_KIND) {
        return [];
    }

    if (node.kind === PROP_KIND) {
        return node.children.flatMap(removedWidgets);
    }

    const object = nodeObject(node);

    return object instanceof Gtk.Widget ? [object] : [];
};

const holdsFocus = (widget: Gtk.Widget, focus: Gtk.Widget): boolean => focus === widget || focus.isAncestor(widget);

const getAncestry = (widget: Gtk.Widget): Gtk.Widget[] => {
    const ancestry: Gtk.Widget[] = [];

    for (let current: Gtk.Widget | null = widget; current !== null; current = current.getParent()) {
        ancestry.push(current);
    }

    return ancestry;
};

const getFocusPath = (root: Gtk.Root): readonly Gtk.Widget[] => {
    const focus = root.getFocus();
    const released = releasedPaths.get(root);

    if (focus === null) {
        return [];
    }

    return released?.next === focus ? released.path : getAncestry(focus);
};

const focusWithin = (widget: Gtk.Widget): Gtk.Widget | null => {
    const focus = widget.getRoot()?.getFocus() ?? null;

    return focus !== null && holdsFocus(widget, focus) ? focus : null;
};

const restoreFocusChildren = (focus: Gtk.Widget): void => {
    let child = focus;
    let isRestored = false;

    for (let parent = child.getParent(); parent !== null; parent = child.getParent()) {
        if (!(parent instanceof Gtk.ListBase) && parent.getFocusChild() !== child) {
            parent.setFocusChild(child);
            isRestored = true;

            if (parent instanceof Gtk.ListBox && child instanceof Gtk.ListBoxRow && child !== focus) {
                moveCursorTo(parent, child);
            }
        }

        child = parent;
    }

    if (isRestored) {
        focus.updatePlatformState(Gtk.AccessiblePlatformState.FOCUSED);
    }
};

const regrabFocus = (focus: Gtk.Widget): void => {
    if (focus instanceof Gtk.Text) {
        focus.grabFocusWithoutSelecting();
    } else {
        focus.grabFocus();
    }

    if (focus.isFocus()) {
        restoreFocusChildren(focus);
    }
};

const keepingFocus = (widgets: readonly Gtk.Widget[], reattach: () => void): void => {
    const focus = widgets.map(focusWithin).find((widget) => widget !== null) ?? null;
    reattach();

    if (focus !== null) {
        regrabFocus(focus);
    }
};

const hasShownFocus = (root: Gtk.Root & Gtk.Widget): boolean => root.getFocus()?.getMapped() === root.getMapped();

const grabNearestAncestor = (widget: Gtk.Widget, root: Gtk.Root & Gtk.Widget): boolean => {
    let ancestor = widget.getParent();

    while (ancestor !== null) {
        if (ancestor.getVisible() && ancestor.grabFocus() && hasShownFocus(root)) {
            return true;
        }

        ancestor = ancestor.getParent();
    }

    return false;
};

const didFocusRow = (list: Gtk.ListBox, row: Gtk.ListBoxRow): boolean => {
    if (!isShown(row) || !(row.grabFocus() || row.childFocus(Gtk.DirectionType.TAB_FORWARD))) {
        return false;
    }

    if (!row.isFocus()) {
        moveCursorTo(list, row);
    }

    return true;
};

const focusRowFrom = (list: Gtk.ListBox, start: number, step: -1 | 1): boolean => {
    let index = start;

    for (let row = list.getRowAtIndex(index); row !== null; row = list.getRowAtIndex(index)) {
        if (didFocusRow(list, row)) {
            return true;
        }

        index += step;
    }

    return false;
};

const focusNeighborRow = (row: Gtk.Widget): boolean => {
    const list = row.getParent();

    if (!(row instanceof Gtk.ListBoxRow) || !(list instanceof Gtk.ListBox)) {
        return false;
    }

    const index = row.getIndex();

    return focusRowFrom(list, index + 1, 1) || focusRowFrom(list, index - 1, -1);
};

const focusFirstOutside = (widget: Gtk.Widget, root: Gtk.Root & Gtk.Widget): boolean =>
    (focusNeighborRow(widget) && hasShownFocus(root)) ||
    grabNearestAncestor(widget, root) ||
    (root.childFocus(Gtk.DirectionType.TAB_FORWARD) && hasShownFocus(root));

const moveFocusOutside = (widget: Gtk.Widget, root: Gtk.Root & Gtk.Widget): void => {
    if (widget === root) {
        root.setFocus(null);

        return;
    }

    const canFocus = widget.getCanFocus();
    widget.setCanFocus(false);

    try {
        if (!keepingSelection(root, () => focusFirstOutside(widget, root))) {
            root.setFocus(null);
        }
    } finally {
        widget.setCanFocus(canFocus);
    }
};

const withImplicitRow = (widget: Gtk.Widget): Gtk.Widget => {
    const parent = widget.getParent();
    const isRow = parent instanceof Gtk.ListBoxRow || parent instanceof Gtk.FlowBoxChild;

    return isRow && !elementNodes.has(parent) ? parent : widget;
};

const findViewPassingFocus = (widget: Gtk.Widget): Adw.TabView | null => {
    const view = widget.getParent()?.getAncestor(Adw.TabView);
    const isPage = view instanceof Adw.TabView && view.getSelectedPage()?.getChild() === widget;

    return isPage && view.getNPages() > 1 ? view : null;
};

const noteEmptiedList = (parent: Gtk.Widget | null): void => {
    if (parent instanceof Gtk.ListBox && parent.isFocus()) {
        emptiedLists.add(parent);
    }
};

const forgetReleasedPaths = (): void => {
    releasedPaths.clear();
};

const noteReleasedFocus = (focus: Gtk.Widget, path: readonly Gtk.Widget[], root: Gtk.Root): void => {
    const next = root.getFocus();

    if (next !== null) {
        releasedFocuses.delete(next);
        releasedFocuses.set(focus, next);
        releasedPaths.set(root, { path, next });
        queueMicrotask(forgetReleasedPaths);
    }
};

const releaseFocus = (node: AnyNode): Adw.TabView | null => {
    let closingView: Adw.TabView | null = null;

    for (const widget of removedWidgets(node).map(withImplicitRow)) {
        const root = widget.getRoot();
        const focus = root?.getFocus() ?? null;

        if (root instanceof Gtk.Widget && focus !== null && holdsFocus(widget, focus)) {
            const view = findViewPassingFocus(widget);

            if (view === null) {
                const path = getFocusPath(root);
                moveFocusOutside(widget, root);
                noteEmptiedList(widget.getParent());
                noteReleasedFocus(focus, path, root);
            } else {
                closingView = view;
            }
        }
    }

    return closingView;
};

const recoverFocus = (view: Adw.TabView): void => {
    const root = view.getRoot();

    if (root instanceof Gtk.Widget && (root.getFocus()?.getRoot() ?? null) === null) {
        moveFocusOutside(view, root);
    }
};

const flushEmptiedLists = (): void => {
    for (const list of emptiedLists) {
        const root = list.getRoot();

        if (root?.getFocus() !== list || keepingSelection(root, () => focusRowFrom(list, 0, 1))) {
            emptiedLists.delete(list);
        }
    }
};

const findReleasedFocus = (focus: Gtk.Widget): Gtk.Widget => {
    let current = focus;

    for (let next = releasedFocuses.get(focus); next !== undefined; next = releasedFocuses.get(current)) {
        current = next;
    }

    return current;
};

const watchHiddenFocus = (widget: Gtk.Widget): void => {
    const root = widget.getRoot();

    if (!(root instanceof Gtk.Widget) || (widget.getStateFlags() & Gtk.StateFlags.FOCUS_WITHIN) === 0) {
        return;
    }

    root.getFrameClock()?.once("after-paint", () => {
        if (root.getFocus() !== null && !hasShownFocus(root)) {
            moveFocusOutside(widget, root);
        }
    });
};

const focusEditing = (label: Gtk.EditableLabel): void => {
    if (!label.getEditing()) {
        return;
    }

    if (label.getMapped()) {
        label.grabFocus();
    } else {
        onceSignal(label, "map", () => {
            queueMicrotask(() => {
                focusEditing(label);
            });
        });
    }
};

const startEditing = (label: Gtk.EditableLabel): void => {
    const field = label.getDelegate();

    if (label.getMapped() || !(field instanceof Gtk.Widget)) {
        label.startEditing();

        return;
    }

    const canFocus = field.getCanFocus();
    startedOffScreen.add(label);
    field.setCanFocus(false);
    label.startEditing();
    field.setCanFocus(canFocus);
};

const flushEditing = (): void => {
    for (const label of startedOffScreen) {
        if (!isWithinHiddenActivity(label)) {
            focusEditing(label);
        }
    }

    startedOffScreen.clear();
};

export {
    findReleasedFocus,
    flushEditing,
    flushEmptiedLists,
    focusEditing,
    focusWithin,
    getAncestry,
    getFocusPath,
    keepingFocus,
    recoverFocus,
    regrabFocus,
    releaseFocus,
    removedWidgets,
    startEditing,
    watchHiddenFocus,
};
