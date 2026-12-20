import { propertyReadComplete, t } from "@gtkx/runtime/internal";
import type { Value } from "@gtkx/gi/gobject";
import { PrintOperation, WebView } from "../webkit.js";

const methods: {
    getProperty: PrintOperation["getProperty"];
    getv: PrintOperation["getv"];
} = PrintOperation.prototype;
const { getProperty, getv } = methods;

const takeReference = t.fn("libgobject-2.0.so.0", "g_object_ref", () => ({
    args: [{ type: t.object("borrowed", undefined, "WebKitWebView"), isRequired: true }],
    returns: t.void,
}));

const isWebViewProperty = (propertyName: string): boolean => propertyName.replaceAll("_", "-") === "web-view";

/* WebKitGTK's web-view getter hands back a reference it does not own, so each read takes one in its place.
 */
function completePropertyRead(this: PrintOperation, propertyName: string, value: unknown): void {
    if (isWebViewProperty(propertyName) && value instanceof WebView) {
        takeReference(value);
    }
}

function completeValueRead(operation: PrintOperation, propertyName: string, value: Value | undefined): void {
    if (isWebViewProperty(propertyName)) {
        completePropertyRead.call(operation, propertyName, value?.getObject());
    }
}

PrintOperation.prototype.getProperty = function (propertyName, value): void {
    getProperty.call(this, propertyName, value);
    completeValueRead(this, propertyName, value);
};
PrintOperation.prototype.getv = function (names): Value[] {
    const values = getv.call(this, names);
    names.forEach((name, index) => {
        completeValueRead(this, name, values[index]);
    });

    return values;
};
Object.defineProperty(PrintOperation.prototype, propertyReadComplete, { value: completePropertyRead });
