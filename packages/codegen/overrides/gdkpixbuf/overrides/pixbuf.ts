import { getHandle, initializeWrapper, reportExternalMemory } from "@gtkx/runtime/internal";
import { Pixbuf } from "../gdkpixbuf.js";

Object.defineProperty(Pixbuf.prototype, initializeWrapper, {
    value: function (this: Pixbuf): void {
        reportExternalMemory(getHandle(this), this.getByteLength());
    },
});
