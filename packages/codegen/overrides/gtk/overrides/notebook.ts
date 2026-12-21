import { deferFinalization, getHandle, propertyReadComplete } from "@gtkx/runtime/internal";
import { Object as GObject, type Value } from "@gtkx/gi/gobject";
import { Notebook } from "../gtk.js";

const methods: {
    getPages: Notebook["getPages"];
    getProperty: Notebook["getProperty"];
    getv: Notebook["getv"];
} = Notebook.prototype;
const { getPages, getProperty, getv } = methods;

/* GtkNotebook expects each pages model it hands out to be finalized before the notebook itself, an order garbage
 * collection does not keep, so a notebook stays allocated until every pages model it handed out is finalized.
 */
function completePropertyRead(this: Notebook, propertyName: string, value: unknown): void {
    if (propertyName === "pages" && value instanceof GObject) {
        deferFinalization(getHandle(this), getHandle(value));
    }
}

function completeValueRead(notebook: Notebook, propertyName: string, value: Value | undefined): void {
    if (propertyName === "pages") {
        completePropertyRead.call(notebook, propertyName, value?.getObject());
    }
}

Notebook.prototype.getPages = function () {
    const pages = getPages.call(this);
    completePropertyRead.call(this, "pages", pages);

    return pages;
};
Notebook.prototype.getProperty = function (propertyName, value): void {
    getProperty.call(this, propertyName, value);
    completeValueRead(this, propertyName, value);
};
Notebook.prototype.getv = function (names): Value[] {
    const values = getv.call(this, names);
    names.forEach((name, index) => {
        completeValueRead(this, name, values[index]);
    });

    return values;
};
Object.defineProperty(Notebook.prototype, propertyReadComplete, { value: completePropertyRead });
