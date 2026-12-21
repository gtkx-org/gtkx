import { deferFinalization, getHandle, propertyReadComplete } from "@gtkx/runtime/internal";
import { Object as GObject, type Value } from "@gtkx/gi/gobject";
import { Assistant, Notebook, Stack } from "../gtk.js";

type PagesOwner = {
    getPages: () => GObject;
    getProperty: GObject["getProperty"];
    getv: GObject["getv"];
};

/**
 * Keeps each object of a class that hands out a list model of its pages allocated until every pages model it handed
 * out is finalized, whichever way the model was read.
 *
 * @internal
 */
function keepPagesOwner(prototype: PagesOwner): void {
    const { getPages, getProperty, getv } = prototype;

    function completePropertyRead(this: PagesOwner, propertyName: string, value: unknown): void {
        if (propertyName === "pages" && value instanceof GObject) {
            deferFinalization(getHandle(this), getHandle(value));
        }
    }

    function completeValueRead(owner: PagesOwner, propertyName: string, value: Value | undefined): void {
        if (propertyName === "pages") {
            completePropertyRead.call(owner, propertyName, value?.getObject());
        }
    }

    prototype.getPages = function (): GObject {
        const pages = getPages.call(this);
        completePropertyRead.call(this, "pages", pages);

        return pages;
    };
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
    Object.defineProperty(prototype, propertyReadComplete, { value: completePropertyRead });
}

/* These widgets expect each pages model they hand out to be finalized before the widget itself, an order garbage
 * collection does not keep.
 */
for (const { prototype } of [Assistant, Notebook, Stack]) {
    keepPagesOwner(prototype);
}

export { keepPagesOwner };
