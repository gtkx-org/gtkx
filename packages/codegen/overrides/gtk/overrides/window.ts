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
 */
function retainDisplay(window: Window): void {
    setData(getHandle(window), "gtkx-display", getHandle(window.getDisplay()), unref);
}

function completeDefaultWidgetProperty(this: Window, propertyName: string): void {
    if (propertyName === "default-widget") {
        retainCurrentDefault(this);
    }
}

function initializeWindow(this: Window): void {
    retainCurrentDefault(this);
    retainDisplay(this);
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
