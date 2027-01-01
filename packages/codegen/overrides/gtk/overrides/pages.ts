import { Object as GObject, Value } from "@gtkx/gi/gobject";
import {
    deferFinalization,
    getHandle,
    keepWhileFollowed,
    keepWrapper,
    propertyReadComplete,
} from "@gtkx/runtime/internal";
import { Assistant, Notebook, Stack } from "../gtk.js";

type ModelOwner<Getter extends string> = Record<Getter, () => GObject> & Pick<GObject, "getProperty" | "getv">;
type KeepOwner = (owner: object, model: GObject) => void;

function keepModelOwner<Getter extends string>(
    prototype: ModelOwner<Getter>,
    getter: Getter,
    property: string,
    keepOwner: KeepOwner,
): void {
    const { [getter]: getModel, getProperty, getv } = prototype;

    function completePropertyRead(this: object, propertyName: string, value: unknown): void {
        if (propertyName === property && value instanceof GObject) {
            keepOwner(this, value);
        }
    }

    function completeValueRead(owner: object, propertyName: string, value: unknown): void {
        if (propertyName === property) {
            completePropertyRead.call(owner, propertyName, value instanceof Value ? value.getObject() : value);
        }
    }

    Object.defineProperties(prototype, {
        [getter]: {
            value: function (this: ModelOwner<Getter>): GObject {
                const model = getModel.call(this);
                keepOwner(this, model);

                return model;
            },
            writable: true,
            configurable: true,
        },
        [propertyReadComplete]: { value: completePropertyRead },
    });

    prototype.getProperty = function (propertyName, value): void {
        getProperty.call(this, propertyName, value);
        completeValueRead(this, propertyName, value);
    };

    prototype.getv = function (names): Value[] {
        const values = getv.call(this, names);

        names.forEach((name, index) => {
            completeValueRead(this, name, values[index]);
        });

        return values;
    };
}

const keepAllocated: KeepOwner = (owner, model) => {
    deferFinalization(getHandle(owner), getHandle(model));
};

/* TODO: GTK 4.22 and libadwaita 1.9 end the app when a list still shows the model of a notebook, an assistant, a stack or
 * a similar widget that goes away. Keep the widget as long as something follows its model. Remove once GTKX requires
 * Glitter 50.48, or releases of both in which the model can outlive its widget.
 * https://github.com/gtkx-org/gtkx/issues/2658
 * https://github.com/gtkx-org/gtkx/issues/4217
 * https://github.com/gtkx-org/gtkx/issues/4219
 * https://github.com/gtkx-org/gtkx/issues/4220
 */
const keepFollowed: KeepOwner = (owner, model) => {
    keepWrapper(owner);
    keepWhileFollowed(getHandle(owner), getHandle(model));
};

const keepPagesOwner: KeepOwner = (owner, pages) => {
    keepAllocated(owner, pages);
    keepFollowed(owner, pages);
};

keepModelOwner(Stack.prototype, "getPages", "pages", keepAllocated);

for (const { prototype } of [Assistant, Notebook]) {
    keepModelOwner(prototype, "getPages", "pages", keepPagesOwner);
}

export { keepFollowed, keepModelOwner, keepPagesOwner };
