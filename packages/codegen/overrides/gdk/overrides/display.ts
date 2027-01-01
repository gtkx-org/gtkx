import { clearContextAfterRenderers, type ExternalObject, getHandle, type Handle, t } from "@gtkx/runtime/internal";
import { Display, GLContext } from "../gdk.js";

const LIB = "libgtk-4.so.1";
const getCurrentContext = t.bind(LIB, "gdk_gl_context_get_current", [], t.buffer);
const getContextDisplay = t.bind(LIB, "gdk_gl_context_get_display", [t.buffer], t.object());
const listWindows = t.bind(LIB, "gtk_window_list_toplevels", [], t.list(t.object(), "full"));
const getWindowDisplay = t.bind(LIB, "gtk_widget_get_display", [t.object()], t.object());
const destroyWindow = t.bind(LIB, "gtk_window_destroy", [t.object()], t.void);

const methods: {
    close: Display["close"];
    runDispose: Display["runDispose"];
} = Display.prototype;

const { close, runDispose } = methods;

const destroyWindows = (display: Display): void => {
    for (const window of listWindows() as ExternalObject<Handle>[]) {
        if (getWindowDisplay(window) === getHandle(display)) {
            destroyWindow(window);
        }
    }
};

const clearContext = (display: Display): void => {
    const context = getCurrentContext();

    if (context !== null && getContextDisplay(context) === getHandle(display)) {
        GLContext.clearCurrent();
    }
};

/* TODO: GTK 4.22 closes a display with its windows still open and its OpenGL context still current. Destroy the windows
 * and clear the context after the `closed` handlers, which can open a window or make a context current. The context gets
 * no wrapper, which would keep it and its surface longer than the display. Remove once every GTK release that GTKX
 * supports does both, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4202
 * https://github.com/gtkx-org/gtkx/issues/4204
 */
const prepareClose = (display: Display): void => {
    destroyWindows(display);
    clearContext(display);
};

methods.close = function (this: Display): void {
    if (!this.isClosed()) {
        this.connect(
            "closed",
            () => {
                prepareClose(this);
            },
            true,
        );
    }

    close.call(this);
};

methods.runDispose = function (this: Display): void {
    prepareClose(this);
    runDispose.call(this);
};

/* TODO: GTK 4.22 leaves an OpenGL context current when a renderer goes away. A display that closes lets go of the
 * renderer with which it read its dmabuf formats after the `closed` handlers, so clear the context with the renderer.
 * Remove once every GTK release that GTKX supports clears the context when its display closes, or GTKX requires Glitter,
 * which does.
 * https://github.com/gtkx-org/gtkx/issues/4202
 */
clearContextAfterRenderers();
