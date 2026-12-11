import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { getHandle, intoValue } from "@gtkx/runtime/internal";
import { ancestors } from "../traversal.js";
import { queryAllControllers, receivesEventsFor } from "./controller.js";
import { locatePress, type Point, type PressLocation } from "./pointer-sequence.js";
import { emitTabViewExtraDrop, isTabViewTab } from "./tab-view-click.js";

/** A drop target that receives a drag event, and the widget it belongs to. */
type Delivery = { dropTarget: Gtk.DropTarget; widget: Gtk.Widget };

/**
 * A drag as the drop targets of a window see it: the content it offers, in the formats GDK can convert it to, the
 * actions its source allows, where the pointer is, and the drop targets that accepted the drag there.
 */
type DropSequence = {
    provider: Gdk.ContentProvider;
    formats: Gdk.ContentFormats;
    actions: Gdk.DragAction;
    location: PressLocation | null;
    accepted: Set<Gtk.DropTarget>;
};

const UNIQUE_ACTIONS = [Gdk.DragAction.COPY, Gdk.DragAction.MOVE, Gdk.DragAction.LINK];

/** Starts a drag of the content with the actions its source allows, offering every format GDK converts it to. */
const createDropSequence = (provider: Gdk.ContentProvider, actions: Gdk.DragAction): DropSequence => ({
    provider,
    formats: provider.refFormats().unionSerializeMimeTypes().unionDeserializeGtypes(),
    actions,
    location: null,
    accepted: new Set(),
});

const uniqueAction = (actions: Gdk.DragAction): Gdk.DragAction =>
    UNIQUE_ACTIONS.find((action) => (actions & action) !== 0) ?? Gdk.DragAction.NONE;

const pathOf = (widget: Gtk.Widget): Gtk.Widget[] => [widget, ...ancestors(widget)];

/** The drop targets of a widget that GTK runs for a drag over `target`, in the order GTK runs them. */
const dropTargetsOf = (widget: Gtk.Widget, target: Gtk.Widget): Gtk.DropTarget[] =>
    queryAllControllers(widget, Gtk.DropTarget).filter((dropTarget) =>
        receivesEventsFor(widget, dropTarget.getPropagationLimit(), target),
    );

/** Whether a drop target accepts the drag, as GTK's default `accept` handler decides: by its actions and types. */
const accepts = (sequence: DropSequence, dropTarget: Gtk.DropTarget): boolean => {
    const formats = dropTarget.getFormats();

    return (
        (dropTarget.getActions() & sequence.actions) !== 0 &&
        (formats === null || formats.matchGtype(sequence.formats) !== GObject.TYPE_INVALID)
    );
};

const pointIn = ({ native, origin }: PressLocation, widget: Gtk.Widget): Point => {
    const [, point] = native.computePoint(widget, new Graphene.Point(origin));

    return { x: point.x, y: point.y };
};

/**
 * Moves the drag over a point of the widget, or over its center, onto the target GTK picks there, and offers the drag
 * to the drop targets of that target and its ancestors.
 */
const enterDrop = (sequence: DropSequence, widget: Gtk.Widget, point?: Point): void => {
    const location = locatePress(widget, point);
    sequence.location = location;

    if (location === null) {
        return;
    }

    for (const pathWidget of pathOf(location.target).toReversed()) {
        for (const dropTarget of dropTargetsOf(pathWidget, location.target)) {
            if (accepts(sequence, dropTarget)) {
                sequence.accepted.add(dropTarget);
            }
        }
    }
};

/**
 * The drop targets that accepted the drag, in the order GTK delivers a drag event to them: capture phase from the
 * window down, then the target's target phase and the bubble phase up to the window.
 */
const deliveryOrder = (sequence: DropSequence, target: Gtk.Widget): Delivery[] => {
    const path = pathOf(target);
    const inPhase = (widget: Gtk.Widget, phase: Gtk.PropagationPhase): Delivery[] =>
        dropTargetsOf(widget, target)
            .filter((dropTarget) => dropTarget.getPropagationPhase() === phase && sequence.accepted.has(dropTarget))
            .map((dropTarget) => ({ dropTarget, widget }));

    return [
        ...path.toReversed().flatMap((widget) => inPhase(widget, Gtk.PropagationPhase.CAPTURE)),
        ...inPhase(target, Gtk.PropagationPhase.TARGET),
        ...path.flatMap((widget) => inPhase(widget, Gtk.PropagationPhase.BUBBLE)),
    ];
};

/** Writes the content in a MIME type as GDK writes a drag's content: directly, or serialized from a type it holds. */
const writeContent = async (
    provider: Gdk.ContentProvider,
    mimeType: string,
    stream: Gio.OutputStream,
): Promise<void> => {
    const formats = provider.refFormats();

    if (formats.containMimeType(mimeType)) {
        await provider.writeMimeTypeAsync(mimeType, stream, GLib.PRIORITY_DEFAULT);

        return;
    }

    const value = new GObject.Value();
    value.init(formats.matchGtype(new Gdk.ContentFormats([mimeType]).unionSerializeGtypes()));
    provider.getValue(value);
    await Gdk.contentSerializeAsync(stream, mimeType, value, GLib.PRIORITY_DEFAULT);
};

/**
 * Reads the content as a value of the type, as GDK reads a drop from a drag of the same application: from the content
 * when it holds that type, or through a MIME type GDK serializes the content to and deserializes the type from.
 */
const readValue = async (provider: Gdk.ContentProvider, type: GObject.Type): Promise<GObject.Value> => {
    const value = new GObject.Value();
    value.init(type);
    const formats = provider.refFormats();

    if (formats.containGtype(type)) {
        provider.getValue(value);

        return value;
    }

    const mimeType = formats
        .unionSerializeMimeTypes()
        .matchMimeType(Gdk.ContentFormats.newForGtype(type).unionDeserializeMimeTypes());

    if (mimeType === null) {
        throw new Error(`GDK cannot convert the dragged content to ${GObject.typeName(type) ?? String(type)}`);
    }

    const stream = Gio.MemoryOutputStream.newResizable();
    await writeContent(provider, mimeType, stream);
    stream.close(null);
    const input = Gio.MemoryInputStream.newFromBytes(stream.stealAsBytes());
    intoValue(getHandle(value), await Gdk.contentDeserializeAsync(input, mimeType, type, GLib.PRIORITY_DEFAULT));

    return value;
};

/**
 * Drops the drag where it is: the first drop target that accepted it in GTK's delivery order reads the content as the
 * first of its types the drag offers and receives `drop`, and no other target does. Returns whether that target took
 * the content.
 */
const dropAt = async (sequence: DropSequence): Promise<boolean> => {
    const { location } = sequence;

    if (location === null) {
        return false;
    }

    const [delivery] = deliveryOrder(sequence, location.target);

    if (delivery === undefined) {
        return false;
    }

    const { dropTarget, widget } = delivery;
    const type = dropTarget.getFormats()?.matchGtype(sequence.formats) ?? GObject.TYPE_INVALID;

    if (type === GObject.TYPE_INVALID) {
        return false;
    }

    const value = await readValue(sequence.provider, type);

    if (isTabViewTab(widget)) {
        return emitTabViewExtraDrop(widget, value, uniqueAction(dropTarget.getActions() & sequence.actions));
    }

    const { x, y } = pointIn(location, widget);

    return dropTarget.emit("drop", value, x, y);
};

export { createDropSequence, dropAt, enterDrop, type DropSequence };
