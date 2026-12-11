import { getHandle, initializeWrapper, reportExternalMemory } from "@gtkx/runtime/internal";
import { Bytes } from "../glib.js";

Object.defineProperty(Bytes.prototype, initializeWrapper, {
    value: function (this: Bytes): void {
        reportExternalMemory(getHandle(this), this.getSize());
    },
});
