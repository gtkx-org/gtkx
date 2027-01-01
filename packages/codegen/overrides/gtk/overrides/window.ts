import { Display, Seat } from "@gtkx/gi/gdk";
import { signalLookup, SignalMatchType } from "@gtkx/gi/gobject";
import {
    getHandle,
    initializeWrapper,
    propertyWriteComplete,
    resolveFunction,
    setWrapperBorrow,
    t,
} from "@gtkx/runtime/internal";
import { Window } from "../gtk.js";

const methods: { setDefaultWidget: Window["setDefaultWidget"] } = Window.prototype;
const { setDefaultWidget } = methods;
const GOBJECT = "libgobject-2.0.so.0";
const setData = t.bind(GOBJECT, "g_object_set_data_full", [t.object(), t.string(), t.object("full"), t.buffer], t.void);
const unref = resolveFunction(GOBJECT, "g_object_unref");
const matchArgs = [t.object(), t.uint32, t.uint32, t.uint32, t.buffer, t.buffer, t.object()];
const findHandler = t.bind(GOBJECT, "g_signal_handler_find", matchArgs, t.biguint64);
const blockHandlers = t.bind(GOBJECT, "g_signal_handlers_block_matched", matchArgs, t.uint32);
const unblockHandlers = t.bind(GOBJECT, "g_signal_handlers_unblock_matched", matchArgs, t.uint32);
const clearNativeDefault = resolveFunction("libgtk-4.so.1", "gtk_window_set_default_widget");

function retainCurrentDefault(window: Window): void {
    const widget = window.getDefaultWidget();
    const handle = getHandle(window);

    if (widget === null) {
        setWrapperBorrow(handle, null, null);
    } else {
        setWrapperBorrow(handle, getHandle(widget), clearNativeDefault);
    }
}

/* TODO: A window of GTK 4.22 uses its display until it is finalized. Keep the display that long. Remove once every GTK
 * release that GTKX supports keeps it, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4205
 */
function retainDisplay(window: Window): void {
    setData(getHandle(window), "gtkx-display", getHandle(window.getDisplay()), unref);
}

/* TODO: A window of GTK 4.22 follows the devices of the default display's seat, also when it is on another display and
 * after it is gone. Block its handler while it is on another display. The handler is not disconnected, because GTK does
 * not connect it again when the window returns. Remove once every GTK release that GTKX supports moves the handler with
 * the window, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4206
 */
function followDefaultSeat(window: Window): void {
    const display = Display.getDefault();
    const seat = display?.getDefaultSeat();

    if (seat === null || seat === undefined) {
        return;
    }

    const run = (action: typeof findHandler, flags: number): unknown =>
        action(
            getHandle(seat),
            SignalMatchType.ID | SignalMatchType.DATA | flags,
            signalLookup("device-removed", Seat),
            0,
            null,
            null,
            getHandle(window),
        );

    if (window.getDisplay() !== display) {
        run(blockHandlers, SignalMatchType.UNBLOCKED);
    } else if (run(findHandler, SignalMatchType.UNBLOCKED) === 0n) {
        run(unblockHandlers, 0);
    }
}

function completeDefaultWidgetProperty(this: Window, propertyName: string): void {
    if (propertyName === "default-widget") {
        retainCurrentDefault(this);
    }
}

function initializeWindow(this: Window): void {
    retainCurrentDefault(this);
    retainDisplay(this);
    followDefaultSeat(this);
    const receiver = new WeakRef(this);

    this.on("notify::default-widget", () => {
        const window = receiver.deref();

        if (window !== undefined) {
            retainCurrentDefault(window);
        }
    });

    this.on("notify::display", () => {
        const window = receiver.deref();

        if (window !== undefined) {
            retainDisplay(window);
            followDefaultSeat(window);
        }
    });
}

/* TODO: Keep the default widget alive until supported GTK clears its borrowed pointer before removal.
 * https://github.com/gtkx-org/gtkx/issues/728
 */
Window.prototype.setDefaultWidget = function (widget): void {
    setDefaultWidget.call(this, widget);
    retainCurrentDefault(this);
};

Object.defineProperties(Window.prototype, {
    [propertyWriteComplete]: { value: completeDefaultWidgetProperty },
    [initializeWrapper]: { value: initializeWindow },
});

export { initializeWindow };
