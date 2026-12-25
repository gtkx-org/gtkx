import * as Gtk from "@gtkx/gi/gtk";
import { onceSignal } from "@gtkx/runtime";
import { type AnyNode, nodeObject, PROP_KIND, TEXT_KIND } from "./node.js";
import { isWithinHiddenActivity } from "./on-screen.js";

/** The outermost widgets below `node`, which leave their parents when React removes it. */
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

/** Gives the focus back to a widget, without selecting the text of a text widget as grabbing the focus would. */
const regrabFocus = (focus: Gtk.Widget): void => {
    if (focus instanceof Gtk.Text) {
        focus.grabFocusWithoutSelecting();
    } else {
        focus.grabFocus();
    }
};

/**
 * Runs `reattach`, which removes `widgets` from their parent and adds them again, and gives the focus back to the
 * widget among them that held it, which GTK would otherwise move to an ancestor once the next frame is painted. A
 * text widget takes it back without selecting its text, as grabbing the focus would.
 */
const keepingFocus = (widgets: readonly Gtk.Widget[], reattach: () => void): void => {
    const focus = widgets.map(focusWithin).find((widget) => widget !== null) ?? null;
    reattach();

    if (focus !== null) {
        regrabFocus(focus);
    }
};

/** Whether the focus of `root` is on a widget that is on screen when `root` is. */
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

const moveFocusOutOf = (widget: Gtk.Widget, root: Gtk.Root & Gtk.Widget): void => {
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

/**
 * Moves the window's focus out of a subtree that is about to be detached, where GTK would move it
 * after the removal: to the nearest visible ancestor that takes the focus, else to the window's
 * first focusable widget outside the subtree, and nowhere when the whole window goes or only
 * widgets that are not on screen take it. Detaching innermost first otherwise leaves the window
 * pointing at an unparented widget, which makes containers such as `GtkPaned` warn.
 */
const releaseFocus = (node: AnyNode): void => {
    for (const widget of removedWidgets(node)) {
        const root = widget.getRoot();
        const focus = root?.getFocus() ?? null;

        if (root instanceof Gtk.Widget && focus !== null && holdsFocus(widget, focus)) {
            moveFocusOutOf(widget, root);
        }
    }
};

/**
 * Moves the window's focus to a widget on screen, or clears it, when GTK moves it out of `widget`, which is about to
 * be hidden, to a widget that is not on screen. GTK moves it once the next frame is painted.
 *
 * TODO: libadwaita 1.9 gives the focus to the hidden sheet of a closed bottom sheet, and GTK runs no shortcuts from
 * there. Remove once a libadwaita release refuses the focus on that sheet and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2678
 */
const watchHiddenFocus = (widget: Gtk.Widget): void => {
    const root = widget.getRoot();

    if (!(root instanceof Gtk.Widget) || (widget.getStateFlags() & Gtk.StateFlags.FOCUS_WITHIN) === 0) {
        return;
    }

    root.getFrameClock()?.once("after-paint", () => {
        if (root.getFocus() !== null && !hasShownFocus(root)) {
            moveFocusOutOf(widget, root);
        }
    });
};

/**
 * Focuses the field of `label`, which React just mounted, once the label is on screen, if it is still being edited. GTK
 * focuses the field when editing starts, which has no effect on a label that is built with `editing` and only then put
 * in a window.
 */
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

const startedOffScreen: Set<Gtk.EditableLabel> = new Set();

/**
 * Starts the editing of `label`, which GTK focuses even off screen, taking the focus from a widget on screen. A label
 * that is not on screen gets the focus from {@link flushEditing} instead.
 */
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

/**
 * Focuses the labels that {@link startEditing} started off screen, once they are on screen. One in a hidden `Activity`
 * is left out, as is one that mounts there.
 */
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
