import { type AnyClass, getInstanceType, typeName } from "@gtkx/runtime";
import type { Accessible, AccessibleAnnouncementPriority } from "../gtk.js";

type Announcer = Pick<Accessible, "announce" | "getAtContext">;

const TEST_CONTEXT_TYPE_NAME = "GtkTestATContext";

const usesTestContext = (accessible: Announcer): boolean =>
    typeName(getInstanceType(accessible.getAtContext())) === TEST_CONTEXT_TYPE_NAME;

/**
 * Makes `announce` do nothing under GTK's test accessibility backend, the one `GTK_A11Y=test` selects
 * and GTKX's test environment uses, and announce as usual under every other backend.
 *
 * @internal Called by the generated `Gtk.Accessible` mixin.
 */
function extendAccessible<T extends AnyClass<Announcer>>(layer: T): T {
    const { announce } = layer.prototype;

    /* TODO: Skip announcements under the test backend until a supported GTK implements them there, since
     * announcing through a realized test context, as a focused widget's is, calls a null function.
     * https://github.com/gtkx-org/gtkx/issues/1466
     */
    Object.defineProperty(layer.prototype, "announce", {
        value: function (this: Announcer, message: string, priority: AccessibleAnnouncementPriority): void {
            if (!usesTestContext(this)) {
                announce.call(this, message, priority);
            }
        },
        writable: true,
        configurable: true,
    });

    return layer;
}

export { extendAccessible };
