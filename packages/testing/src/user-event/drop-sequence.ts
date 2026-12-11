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

/** The status a drop target sets for a drag event: the actions it supports, and the one it prefers. */
type DropStatus = { actions: Gdk.DragAction; preferred: Gdk.DragAction };

/**
 * A drag as the drop targets of a window see it: the content it offers, in the formats GDK can convert it to, the
 * actions its source allows, the action negotiated from the last status a drop target set and the actions the drop
 * reports, where the pointer is, and the drop targets the drag entered there.
 */
type DropSequence = {
    provider: Gdk.ContentProvider;
    formats: Gdk.ContentFormats;
    offered: Gdk.DragAction;
    action: Gdk.DragAction;
    actions: Gdk.DragAction;
    location: PressLocation | null;
    entered: Set<Gtk.DropTarget>;
};

const UNIQUE_ACTIONS = [Gdk.DragAction.COPY, Gdk.DragAction.MOVE, Gdk.DragAction.LINK];

const NO_STATUS: DropStatus = { actions: Gdk.DragAction.NONE, preferred: Gdk.DragAction.NONE };

/** Starts a drag of the content with the actions its source allows, offering every format GDK converts it to. */
const createDropSequence = (provider: Gdk.ContentProvider, offered: Gdk.DragAction): DropSequence => ({
    provider,
    formats: provider.refFormats().unionSerializeMimeTypes().unionDeserializeGtypes(),
    offered,
    action: Gdk.DragAction.NONE,
    actions: offered,
    location: null,
    entered: new Set(),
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

/**
 * The location's point in a widget: the point as it was given for the widget it was given for, and converted from that
 * widget's coordinates for any other, so the single-precision conversion through the native's coordinates never rounds
 * it.
 */
const pointIn = ({ widget, point }: PressLocation, receiver: Gtk.Widget): Point => {
    if (receiver === widget) {
        return point;
    }

    const [, converted] = widget.computePoint(receiver, new Graphene.Point(point));

    return { x: converted.x, y: converted.y };
};

/**
 * Emits `enter` or `motion` on a drop target and returns the status it sets. The signals' default handlers read the
 * `Gdk.Drop`, which only GDK creates, so a target without a handler of its own prefers what they would: the first of
 * its actions the drop reports.
 */
const statusOf = (
    sequence: DropSequence,
    { dropTarget, widget }: Delivery,
    signal: "enter" | "motion",
    location: PressLocation,
): DropStatus => {
    const { x, y } = pointIn(location, widget);
    const preferred = GObject.signalHasHandlerPending(
        dropTarget,
        GObject.signalLookup(signal, Gtk.DropTarget),
        0,
        false,
    )
        ? dropTarget.emit(signal, x, y)
        : dropTarget.getActions() & sequence.actions;

    return { actions: dropTarget.getActions(), preferred: uniqueAction(preferred) };
};

/**
 * Settles the drag's action after a drag event from the first status a drop target set during it, as the compositor
 * negotiates it: the preferred action when the source allows it, or else the first action both sides allow. Without a
 * status, no action is negotiated and the drop reports the source's actions.
 */
const settleAction = (sequence: DropSequence, statuses: DropStatus[]): void => {
    const { actions, preferred } = statuses.find((status) => status.preferred !== Gdk.DragAction.NONE) ?? NO_STATUS;
    const available = actions & sequence.offered;
    sequence.action = (preferred & available) === 0 ? uniqueAction(available) : preferred;
    sequence.actions = sequence.action === Gdk.DragAction.NONE ? sequence.offered : sequence.action;
};

/**
 * Moves the drag onto the target of a location, or off the window, as GTK's crossing does when the target changes:
 * the drop targets of the widgets the drag left receive `leave`, innermost first, then those of the widgets it
 * entered that accept it receive `enter`, outermost first. A drag that moves to another surface leaves the first one
 * entirely and enters the new one as a new drop.
 */
const crossTo = (sequence: DropSequence, location: PressLocation | null): void => {
    const previous = sequence.location;
    sequence.location = location;

    if (previous?.target === location?.target) {
        return;
    }

    const oldPath = previous === null ? [] : pathOf(previous.target);
    const newPath = location === null ? [] : pathOf(location.target);
    const isSameSurface = previous?.native === location?.native;

    for (const widget of isSameSurface ? oldPath.filter((left) => !newPath.includes(left)) : oldPath) {
        for (const dropTarget of queryAllControllers(widget, Gtk.DropTarget)) {
            if (sequence.entered.delete(dropTarget)) {
                dropTarget.emit("leave");
            }
        }
    }

    if (location === null) {
        return;
    }

    if (!isSameSurface) {
        settleAction(sequence, []);
    }

    const entered = (isSameSurface ? newPath.filter((reached) => !oldPath.includes(reached)) : newPath)
        .toReversed()
        .flatMap((widget) =>
            dropTargetsOf(widget, location.target)
                .filter((dropTarget) => accepts(sequence, dropTarget))
                .map((dropTarget) => ({ dropTarget, widget })),
        );
    const statuses = entered.map((delivery) => {
        sequence.entered.add(delivery.dropTarget);

        return statusOf(sequence, delivery, "enter", location);
    });
    settleAction(sequence, statuses);
};

/** Brings the drag onto a point of the widget, or its center, as GTK does when a drag enters the widget's surface. */
const enterDrop = (sequence: DropSequence, widget: Gtk.Widget, point?: Point): void => {
    crossTo(sequence, locatePress(widget, point));
};

/**
 * The drop targets the drag entered, in the order GTK delivers a drag event to them: capture phase from the window
 * down, then the target's target phase and the bubble phase up to the window.
 */
const deliveryOrder = (sequence: DropSequence, target: Gtk.Widget): Delivery[] => {
    const path = pathOf(target);
    const inPhase = (widget: Gtk.Widget, phase: Gtk.PropagationPhase): Delivery[] =>
        dropTargetsOf(widget, target)
            .filter((dropTarget) => dropTarget.getPropagationPhase() === phase && sequence.entered.has(dropTarget))
            .map((dropTarget) => ({ dropTarget, widget }));

    return [
        ...path.toReversed().flatMap((widget) => inPhase(widget, Gtk.PropagationPhase.CAPTURE)),
        ...inPhase(target, Gtk.PropagationPhase.TARGET),
        ...path.flatMap((widget) => inPhase(widget, Gtk.PropagationPhase.BUBBLE)),
    ];
};

/**
 * Moves the drag to a point of the widget, or to its center: the drag crosses onto the target GTK picks there, and
 * every drop target it entered receives `motion` in GTK's delivery order.
 */
const moveDrop = (sequence: DropSequence, widget: Gtk.Widget, point?: Point): void => {
    const location = locatePress(widget, point);
    crossTo(sequence, location);

    if (location !== null) {
        settleAction(
            sequence,
            deliveryOrder(sequence, location.target).map((delivery) =>
                statusOf(sequence, delivery, "motion", location),
            ),
        );
    }
};

/** Moves the drag off the window: the drop targets it entered receive `leave`, innermost first. */
const leaveDrop = (sequence: DropSequence): void => {
    crossTo(sequence, null);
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
 * Drops the drag where it is, when the last status negotiated an action: the first drop target the drag entered, in
 * GTK's delivery order, reads the content as the first of its types the drag offers and receives `drop`, and no other
 * target does. Returns whether that target took the content.
 */
const dropAt = async (sequence: DropSequence): Promise<boolean> => {
    const { location } = sequence;

    if (location === null || sequence.action === Gdk.DragAction.NONE) {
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
        return emitTabViewExtraDrop(widget, value, sequence.actions);
    }

    const { x, y } = pointIn(location, widget);

    return dropTarget.emit("drop", value, x, y);
};

export { createDropSequence, dropAt, enterDrop, leaveDrop, moveDrop, type DropSequence };
