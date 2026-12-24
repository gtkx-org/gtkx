import * as Gtk from "@gtkx/gi/gtk";
import { type Bounds, getLinkBounds } from "../label-links.js";
import { owningWidget } from "../traversal.js";
import { usageError } from "../usage-error.js";
import { describeWidget, waitForPointer } from "./event-wrapper.js";
import type { PointerOptions } from "./pointer-sequence.js";

/** The widget a pointer helper acts on and the point in it, whose missing coordinates the helper defaults. */
type PointerTarget = { widget: Gtk.Widget; at: PointerOptions };

/**
 * The bounds of an accessible object in the widget that exposes it, or null when it reports none. As GTK reads them, an
 * object gives its bounds in its accessible parent's coordinates, and in the widget's when that parent reports none.
 */
const getObjectBounds = (object: Gtk.Accessible): Bounds | null => {
    const [hasBounds, x, y, width, height] = object.getBounds();

    if (!hasBounds) {
        return getLinkBounds(object);
    }

    const parent = object.getAccessibleParent();
    const origin = parent === null || parent instanceof Gtk.Widget ? null : getObjectBounds(parent);

    return { x: x + (origin?.x ?? 0), y: y + (origin?.y ?? 0), width, height };
};

/**
 * Finds where a pointer helper acts. A widget is acted on at the given point. Any other accessible object is acted on in
 * the widget that exposes it, once that has been laid out: the point counts from the top-left corner of the object's
 * bounds, and a missing coordinate is their middle.
 */
const locateTarget = async (target: Gtk.Accessible, at: PointerOptions = {}): Promise<PointerTarget> => {
    if (target instanceof Gtk.Widget) {
        return { widget: target, at };
    }

    const widget = owningWidget(target);

    if (widget === null) {
        throw usageError(new TypeError("Expected a Gtk.Widget, or an accessible object that a widget exposes"));
    }

    await waitForPointer(widget);
    const bounds = getObjectBounds(target);

    if (bounds === null) {
        throw usageError(
            new Error(
                `Cannot dispatch user event: ${describeWidget(target)} reports no bounds in ` +
                    `${describeWidget(widget)}, the widget that exposes it`,
            ),
        );
    }

    return {
        widget,
        at: { x: bounds.x + (at.x ?? bounds.width / 2), y: bounds.y + (at.y ?? bounds.height / 2) },
    };
};

export { locateTarget };
