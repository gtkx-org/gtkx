import type { AnyClass, NativeInstance } from "@gtkx/runtime";
import { getHandle, keepWrapper, t } from "@gtkx/runtime/internal";
import type { FileChooser, FileFilter } from "../gtk.js";

type FileChooserLayer = Pick<FileChooser, "getFilters" | "removeFilter">;

const reference = t.bind("libgobject-2.0.so.0", "g_object_ref", [t.object()], t.void);
const removedFilters: WeakMap<object, Set<object>> = new WeakMap();

/* TODO: GTK 4.22 gives up a file filter once more than it may when it leaves a file chooser, and the name field of the
 * chooser goes on using it. Give GTK a reference for the first, and keep the filter as long as the chooser for the
 * second. Remove once every GTK release that GTKX supports leaves a removed filter to the app, or GTKX requires Glitter,
 * which does.
 * https://github.com/gtkx-org/gtkx/issues/4225
 */
function extendFileChooser<T extends AnyClass<FileChooserLayer>>(layer: T): T {
    const { removeFilter } = layer.prototype;

    Object.defineProperty(layer.prototype, "removeFilter", {
        value: function (this: FileChooserLayer, filter: NativeInstance<FileFilter>): void {
            if ([...this.getFilters()].some((item) => item === filter)) {
                reference(getHandle(filter));
                keepWrapper(this);
                removedFilters.getOrInsertComputed(this, () => new Set()).add(filter);
            }

            removeFilter.call(this, filter);
        },
        writable: true,
        configurable: true,
    });

    return layer;
}

export { extendFileChooser };
