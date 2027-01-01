import { Drop } from "@gtkx/gi/gdk";
import { signalAddEmissionHook, signalLookup, typeCheckValueHolds, typeClassRef } from "@gtkx/gi/gobject";
import { getHandle, keepWrapper, resolveFunction, t } from "@gtkx/runtime/internal";
import { DragIcon, DropTargetAsync, IconView, StateFlags, TreeView, Widget, Window } from "../gtk.js";

const LIB = "libgobject-2.0.so.0";
const getObject = t.bind(LIB, "g_value_get_object", [t.buffer], t.buffer);
const setData = t.bind(LIB, "g_object_set_data_full", [t.buffer, t.string(), t.object("full"), t.buffer], t.void);
const unref = resolveFunction(LIB, "g_object_unref");
const hoveredViews: WeakMap<Drop, Set<IconView | TreeView>> = new WeakMap();

const findPressed = (widget: Widget): Widget[] => {
    if ((widget.getStateFlags() & StateFlags.ACTIVE) === 0) {
        return [];
    }

    const pressed = [widget];

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        pressed.push(...findPressed(child));
    }

    return pressed;
};

typeClassRef(Widget);
typeClassRef(DropTargetAsync);

/* TODO: A text, text view, tree view, icon view or places sidebar of GTK 4.22 stays part of the drag it started until the
 * drag has ended. Keep the pressed widget and its parents, which follow it, when GTK shows the icon of a drag, whose data
 * lasts as long as the drag. The icon gets no wrapper, which would keep it longer. Remove once GTKX requires a GTK release
 * in which such a widget leaves its drag when it goes away.
 * https://github.com/gtkx-org/gtkx/issues/4144
 */
signalAddEmissionHook(signalLookup("show", Widget), 0, (_hint, [shown]) => {
    if (shown !== undefined && typeCheckValueHolds(shown, DragIcon)) {
        const icon = getObject(getHandle(shown));

        for (const [index, widget] of Window.listToplevels().flatMap(findPressed).entries()) {
            setData(icon, `gtkx-pressed-widget-${String(index)}`, getHandle(widget), unref);
        }
    }

    return true;
});

/* TODO: A tree view or icon view of GTK 4.22 stays part of the drop it reads a row from until it has the row. Keep the
 * view as long as the drop. Remove once GTKX requires a GTK release that keeps such a view.
 * https://github.com/gtkx-org/gtkx/issues/4145
 */
for (const signal of ["drag-motion", "drop"]) {
    signalAddEmissionHook(signalLookup(signal, DropTargetAsync), 0, (_hint, [target, dropped]) => {
        const controller: unknown = target?.getObject();
        const drop = dropped?.getObject();
        const view = controller instanceof DropTargetAsync ? controller.getWidget() : null;

        if (drop instanceof Drop && (view instanceof IconView || view instanceof TreeView)) {
            keepWrapper(drop);
            hoveredViews.getOrInsertComputed(drop, () => new Set()).add(view);
        }

        return true;
    });
}
