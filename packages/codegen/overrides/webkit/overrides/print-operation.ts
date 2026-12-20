import { propertyReadComplete, t } from "@gtkx/runtime/internal";
import { PrintOperation, WebView } from "../webkit.js";

const methods: { getProperty: PrintOperation["getProperty"] } = PrintOperation.prototype;
const { getProperty } = methods;

const takeReference = t.fn("libgobject-2.0.so.0", "g_object_ref", () => ({
    args: [{ type: t.object("borrowed", undefined, "WebKitWebView"), isRequired: true }],
    returns: t.void,
}));

/* WebKitGTK's web-view getter hands back a reference it does not own, so each read takes one in its place.
 */
function completePropertyRead(this: PrintOperation, propertyName: string, value: unknown): void {
    if (propertyName === "web-view" && value instanceof WebView) {
        takeReference(value);
    }
}

PrintOperation.prototype.getProperty = function (propertyName, value): void {
    getProperty.call(this, propertyName, value);
    completePropertyRead.call(this, propertyName, propertyName === "web-view" ? value.getObject() : null);
};
Object.defineProperty(PrintOperation.prototype, propertyReadComplete, { value: completePropertyRead });
