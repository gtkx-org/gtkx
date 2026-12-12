import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import { getHandle, t } from "@gtkx/runtime/internal";

type FindSignalHandler = (
    instance: unknown,
    mask: number,
    signalId: number,
    detail: number,
    closure: null,
    func: null,
    data: null,
) => number;

const GOBJECT_LIB = "libgobject-2.0.so.0";
const GTK_LIB = "libgtk-4.so.1";
const SIGNAL_MATCH_ID = 1;

const findSignalHandler = t.fn(GOBJECT_LIB, "g_signal_handler_find", {
    args: [
        { type: t.object("borrowed") },
        { type: t.uint32 },
        { type: t.uint32 },
        { type: t.uint32 },
        { type: t.buffer },
        { type: t.buffer },
        { type: t.buffer },
    ],
    returns: t.uint64,
}) as FindSignalHandler;

const getEventValue = t.fn(GOBJECT_LIB, "g_value_get_pointer", {
    args: [
        {
            type: t.boxed("GValue", {
                ownership: "borrowed",
                sharedLibrary: GOBJECT_LIB,
                getTypeFnName: "g_value_get_type",
                size: 24,
            }),
        },
    ],
    returns: t.fundamental(GTK_LIB, "gdk_event_ref", "gdk_event_unref", {
        ownership: "borrowed",
        typeName: "GdkEvent",
        fallbackClass: () => Gdk.Event,
    }),
}) as (value: unknown) => Gdk.Event;

const isGrabCrossing = (event: Gdk.Event): boolean =>
    event instanceof Gdk.CrossingEvent && event.getMode() === Gdk.CrossingMode.GRAB;

/**
 * Keeps GDK's grab crossing out of the popovers that open in a test. When an autohide popover opens, GDK grabs the
 * seat and, as the pointer is not over the new surface, emits a leave and an enter in grab mode on it at (-1, -1).
 * GTK handles them before the popover's first layout, so the widget it picks there and its ancestors receive `enter`
 * although no pointer moved onto the popover. GTK connects its handler of a surface's events when it creates the
 * surface, ahead of any other, so an emission hook, which runs before every handler, blocks that handler for the
 * grab crossings of popup surfaces and unblocks it for their other events.
 */
const ignorePopoverGrabCrossings = (): void => {
    GObject.typeClassRef(Gdk.Surface);
    const eventSignal = GObject.signalLookup("event", Gdk.Surface);
    const blockedHandlers = new WeakMap<Gdk.Surface, number>();

    GObject.signalAddEmissionHook(eventSignal, 0, (_hint, [surfaceValue, eventValue]) => {
        const surface = surfaceValue?.getObject();

        if (!(surface instanceof Gdk.Popup) || eventValue === undefined) {
            return true;
        }

        const isSkipped = isGrabCrossing(getEventValue(getHandle(eventValue)));
        const blocked = blockedHandlers.get(surface);

        if (isSkipped && blocked === undefined) {
            const handler = findSignalHandler(getHandle(surface), SIGNAL_MATCH_ID, eventSignal, 0, null, null, null);
            GObject.signalHandlerBlock(surface, handler);
            blockedHandlers.set(surface, handler);
        } else if (!isSkipped && blocked !== undefined) {
            GObject.signalHandlerUnblock(surface, blocked);
            blockedHandlers.delete(surface);
        }

        return true;
    });
};

export { ignorePopoverGrabCrossings };
