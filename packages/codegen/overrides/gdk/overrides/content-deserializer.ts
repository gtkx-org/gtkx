import type { JsValue } from "@gtkx/runtime";
import { Value } from "@gtkx/gi/gobject";
import { getHandle, intoValue, t } from "@gtkx/runtime/internal";
import { ContentDeserializer } from "../gdk.js";

declare module "../gdk.js" {
    interface ContentDeserializer {
        /**
         * Stores the deserialized object in the `GObject.Value` the operation passes to its reader. The value already
         * holds the type `getGtype` returns, so `value` must be of that type. Call it before `returnSuccess`, or
         * before the promise resolves under `future.v3AsyncSerializers`.
         *
         * @param value the deserialized object
         * @throws If `value` does not fit the type `getGtype` returns.
         * @example
         * Gdk.contentRegisterDeserializer("application/x-note", Note, (deserializer) => {
         *     deserializer.setValue(new Note());
         *     deserializer.returnSuccess();
         * });
         */
        setValue(value: JsValue): void;
    }
}

const deserializerValue = t.fn("libgtk-4.so.1", "gdk_content_deserializer_get_value", () => ({
    args: [{ type: t.object("borrowed", undefined, "GdkContentDeserializer"), isRequired: true }],
    returns: t.struct("borrowed", { size: 24, wrapperClass: Value }),
}));

ContentDeserializer.prototype.setValue = function (this: ContentDeserializer, value: JsValue): void {
    intoValue(getHandle(deserializerValue(this) as Value), value);
};
