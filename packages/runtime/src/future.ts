import type { RuntimeFuture } from "@gtkx/utils";
import { makeSymbolsGlobal } from "./native-bindings.js";
import { collectWrappers } from "./registry.js";
import { closeReplyDescriptors } from "./reply-descriptors.js";
import { refuseInvalidText } from "./text.js";

const applyFuture = (future: RuntimeFuture): void => {
    if (!future.v3LocalSymbols) {
        makeSymbolsGlobal();
    }

    if (future.v3CollectWrappers) {
        collectWrappers();
    }

    if (future.v3ClosedReplyDescriptors) {
        closeReplyDescriptors();
    }

    if (future.v3InvalidTextErrors) {
        refuseInvalidText();
    }
};

export { applyFuture };
