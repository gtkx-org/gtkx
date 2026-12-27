import {
    getHandle,
    initializeWrapper,
    propertyWriteComplete,
    resolveFunction,
    setWrapperBorrow,
} from "@gtkx/runtime/internal";
import { Window } from "../gtk.js";

const methods: { setDefaultWidget: Window["setDefaultWidget"] } = Window.prototype;
const { setDefaultWidget } = methods;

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

function completeDefaultWidgetProperty(this: Window, propertyName: string): void {
    if (propertyName === "default-widget") {
        retainCurrentDefault(this);
    }
}

/**
 * Keeps the default widget of a window from the creation of the window's wrapper on. The `initializeWrapper` method of a
 * class that derives from `Window` replaces this one, so it must call it.
 *
 * @internal
 */
function initializeWindow(this: Window): void {
    retainCurrentDefault(this);
    const receiver = new WeakRef(this);
    this.on("notify::default-widget", () => {
        const window = receiver.deref();

        if (window !== undefined) {
            retainCurrentDefault(window);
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
