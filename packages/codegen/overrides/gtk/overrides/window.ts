import { Display, Seat } from "@gtkx/gi/gdk";
import { signalLookup, SignalMatchType, Value } from "@gtkx/gi/gobject";
import {
    getHandle,
    initializeWrapper,
    propertyWriteComplete,
    propertyWriteStart,
    resolveFunction,
    setWrapperBorrow,
    t,
} from "@gtkx/runtime/internal";
import { IMMulticontext, Window } from "../gtk.js";

const methods: {
    setDefaultWidget: Window["setDefaultWidget"];
    setStartupId: Window["setStartupId"];
} = Window.prototype;

const { setDefaultWidget, setStartupId } = methods;
const GOBJECT = "libgobject-2.0.so.0";
const setData = t.bind(GOBJECT, "g_object_set_data_full", [t.object(), t.string(), t.object("full"), t.buffer], t.void);
const unref = resolveFunction(GOBJECT, "g_object_unref");
const matchArgs = [t.object(), t.uint32, t.uint32, t.uint32, t.buffer, t.buffer, t.object()];
const findHandler = t.bind(GOBJECT, "g_signal_handler_find", matchArgs, t.biguint64);
const blockHandlers = t.bind(GOBJECT, "g_signal_handlers_block_matched", matchArgs, t.uint32);
const unblockHandlers = t.bind(GOBJECT, "g_signal_handlers_unblock_matched", matchArgs, t.uint32);
const clearNativeDefault = resolveFunction("libgtk-4.so.1", "gtk_window_set_default_widget");
const preparedDisplays: WeakSet<Display> = new WeakSet();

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

/* TODO: GTK 4.22 asks a Wayland compositor for its text input when the first text field gets the focus. A field that goes
 * away before the answer stays the current one, which ends the app when the compositor gives a window the focus. Get the
 * text input with the first window of a display. Remove once every GTK release that GTKX supports forgets such a field,
 * or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/3080
 */
function prepareTextInput(window: Window): void {
    const display = window.getDisplay();

    if (preparedDisplays.has(display)) {
        return;
    }

    preparedDisplays.add(display);
    const context = new IMMulticontext();
    context.setClientWidget(window);
    context.reset();
    context.setClientWidget(null);

    if (context.getContextId() === "wayland") {
        display.sync();
    }
}

/* TODO: GTK 4.22 ends the app when the startup ID of a realized window is unset. Leave the ID then, which GTK drops by
 * itself when it shows the window. Remove once every GTK release that GTKX supports accepts NULL there, or GTKX requires
 * Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4223
 */
function canWriteStartupId(window: Window, startupId: unknown): boolean {
    return startupId != null || !window.getRealized();
}

function startPropertyWrite(this: Window, propertyName: string, value: unknown): boolean {
    return propertyName !== "startup-id" || canWriteStartupId(this, value instanceof Value ? value.getString() : value);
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
    prepareTextInput(this);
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
            prepareTextInput(window);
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

methods.setStartupId = function (this: Window, startupId): void {
    if (canWriteStartupId(this, startupId)) {
        setStartupId.call(this, startupId);
    }
};

Object.defineProperties(Window.prototype, {
    [propertyWriteStart]: { value: startPropertyWrite },
    [propertyWriteComplete]: { value: completeDefaultWidgetProperty },
    [initializeWrapper]: { value: initializeWindow },
});

export { initializeWindow };
