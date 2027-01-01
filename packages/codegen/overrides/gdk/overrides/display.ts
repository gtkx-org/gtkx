import { getHandle, t } from "@gtkx/runtime/internal";
import { Display, GLContext } from "../gdk.js";

const LIB = "libgtk-4.so.1";
const getCurrentContext = t.bind(LIB, "gdk_gl_context_get_current", [], t.buffer);
const getContextDisplay = t.bind(LIB, "gdk_gl_context_get_display", [t.buffer], t.object());
const methods: { close: Display["close"] } = Display.prototype;
const { close } = methods;

/* TODO: GTK 4.22 closes a display without clearing its current OpenGL context. Clear it after the `closed` handlers,
 * which can make one current. The context gets no wrapper, which would keep it and its surface longer than the display.
 * Remove once every GTK release that GTKX supports clears it, or GTKX requires Glitter, which does.
 */
methods.close = function (this: Display): void {
    if (!this.isClosed()) {
        this.connect(
            "closed",
            () => {
                const context = getCurrentContext();

                if (context !== null && getContextDisplay(context) === getHandle(this)) {
                    GLContext.clearCurrent();
                }
            },
            true,
        );
    }

    close.call(this);
};
