import { runWaitingCallbacks } from "@gtkx/runtime/internal";
import { Element } from "../gst.js";

const methods: { setState: Element["setState"] } = Element.prototype;
const { setState } = methods;

/* A state change can wait for a streaming thread that itself waits for the main thread to run a callback, even one
 * that was removed since.
 * https://github.com/gtkx-org/gtkx/issues/3907
 */
Element.prototype.setState = function (state) {
    runWaitingCallbacks();

    return setState.call(this, state);
};
