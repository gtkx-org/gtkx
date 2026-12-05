import { collectWrappers } from "@gtkx/runtime/internal";
import { elements, future } from "virtual:gtkx-config";
import "./element-behaviors.js";
import { registerElements } from "./reconciler/registry.js";

if (future.v3CollectWrappers) {
    collectWrappers();
}

registerElements(elements, { isPrepended: true });
