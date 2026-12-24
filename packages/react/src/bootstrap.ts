import { closeReplyDescriptors, collectWrappers, refuseInvalidText } from "@gtkx/runtime/internal";
import { elements, future } from "virtual:gtkx-config";
import "./element-behaviors.js";
import { registerElements } from "./reconciler/registry.js";

if (future.v3CollectWrappers) {
    collectWrappers();
}

if (future.v3ClosedReplyDescriptors) {
    closeReplyDescriptors();
}

if (future.v3InvalidTextErrors) {
    refuseInvalidText();
}

registerElements(elements, { isPrepended: true });
