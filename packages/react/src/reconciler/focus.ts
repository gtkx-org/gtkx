import * as Gtk from "@gtkx/gi/gtk";
import { onceSignal } from "@gtkx/runtime";
import { type AnyNode, nodeObject, PROP_KIND, TEXT_KIND } from "./node.js";
import { isWithinHiddenActivity } from "./on-screen.js";

const startedOffScreen: Set<Gtk.EditableLabel> = new Set();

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

const focusWithin = (widget: Gtk.Widget): Gtk.Widget | null => {
    const focus = widget.getRoot()?.getFocus() ?? null;

    return focus !== null && holdsFocus(widget, focus) ? focus : null;
};

const regrabFocus = (focus: Gtk.Widget): void => {
    if (focus instanceof Gtk.Text) {
        focus.grabFocusWithoutSelecting();
    } else {
        focus.grabFocus();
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

const focusFirstOutside = (widget: Gtk.Widget, root: Gtk.Root & Gtk.Widget): boolean =>
    grabNearestAncestor(widget, root) || (root.childFocus(Gtk.DirectionType.TAB_FORWARD) && hasShownFocus(root));

const moveFocusOutside = (widget: Gtk.Widget, root: Gtk.Root & Gtk.Widget): void => {
    if (widget === root) {
        root.setFocus(null);

        return;
    }

    const canFocus = widget.getCanFocus();
    widget.setCanFocus(false);

    try {
        if (!focusFirstOutside(widget, root)) {
            root.setFocus(null);
        }
    } finally {
        widget.setCanFocus(canFocus);
    }
};

const releaseFocus = (node: AnyNode): void => {
    for (const widget of removedWidgets(node)) {
        const root = widget.getRoot();
        const focus = root?.getFocus() ?? null;

        if (root instanceof Gtk.Widget && focus !== null && holdsFocus(widget, focus)) {
            moveFocusOutside(widget, root);
        }
    }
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
    flushEditing,
    focusEditing,
    focusWithin,
    keepingFocus,
    regrabFocus,
    releaseFocus,
    removedWidgets,
    startEditing,
    watchHiddenFocus,
};
