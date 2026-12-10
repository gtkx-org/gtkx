import { deferFinalization, getHandle } from "@gtkx/runtime/internal";
import { Notebook } from "../gtk.js";

const methods: {
    getPages: Notebook["getPages"];
    getProperty: Notebook["getProperty"];
} = Notebook.prototype;
const { getPages, getProperty } = methods;

/* GtkNotebook expects each pages model it hands out to be finalized before the notebook itself, an order garbage
 * collection does not keep, so a notebook stays allocated until every pages model it handed out is finalized.
 */
Notebook.prototype.getPages = function () {
    const pages = getPages.call(this);
    deferFinalization(getHandle(this), getHandle(pages));

    return pages;
};
Notebook.prototype.getProperty = function (propertyName, value): void {
    getProperty.call(this, propertyName, value);
    const pages = propertyName === "pages" ? value.getObject() : null;

    if (pages !== null) {
        deferFinalization(getHandle(this), getHandle(pages));
    }
};
Object.defineProperty(Notebook.prototype, "pages", {
    ...Object.getOwnPropertyDescriptor(Notebook.prototype, "pages"),
    get(this: Notebook) {
        return this.getPages();
    },
});
