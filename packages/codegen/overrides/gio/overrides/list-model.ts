import type { AnyClass } from "@gtkx/runtime";
import type * as GObject from "@gtkx/gi/gobject";
import type { ListModel } from "../gio.js";

declare module "../gio.js" {
    interface ListModel {
        /**
         * Lists the model's items in order with `for…of`, spread or `Array.from`, as in GJS. Each step reads the
         * next position with `getItem`, so a loop ends at the model's end as it is at that step.
         *
         * @returns an iterator over the model's items
         * @example
         * const monitors = [...display.getMonitors()];
         */
        [Symbol.iterator](): Generator<GObject.Object, void, undefined>;
    }
}

function* listItems(this: ListModel): Generator<GObject.Object, void, undefined> {
    for (let position = 0; position < this.getNItems(); position++) {
        const item = this.getItem(position);

        if (item === null) {
            return;
        }

        yield item;
    }
}

/**
 * Makes every `Gio.ListModel` iterable, including classes that `registerClass` makes implement it.
 *
 * @internal Called by the generated `Gio.ListModel` mixin.
 */
function extendListModel<T extends AnyClass>(layer: T): T {
    Object.defineProperty(layer.prototype, Symbol.iterator, { value: listItems, writable: true, configurable: true });

    return layer;
}

export { extendListModel };
