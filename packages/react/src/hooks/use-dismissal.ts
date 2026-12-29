import type * as GObject from "@gtkx/gi/gobject";
import { offSignal, onSignal } from "@gtkx/runtime";
import { useLayoutEffect } from "react";
import { warnDismissal, watchDismissal } from "../utils/dismissal.js";
import { useLatestRef } from "./use-latest-ref.js";

const useRefusedCloseWarning = (
    object: GObject.Object | null,
    isRefusing: boolean,
    key: string,
    message: () => string,
): void => {
    const messageRef = useLatestRef(message);

    useLayoutEffect(() => {
        if (object === null || !isRefusing) {
            return;
        }

        const warn = (): void => {
            warnDismissal(key, messageRef.current());
        };

        onSignal(object, "close-attempt", warn);

        return () => {
            offSignal(object, "close-attempt", warn);
        };
    }, [object, isRefusing, key, messageRef]);
};

const useDismissalWatch = (
    object: GObject.Object | null,
    signal: string,
    key: string,
    check: () => string | null,
): void => {
    const checkRef = useLatestRef(check);

    useLayoutEffect(() => {
        if (object === null) {
            return;
        }

        return watchDismissal(object, signal, key, () => checkRef.current());
    }, [object, signal, key, checkRef]);
};

export { useDismissalWatch, useRefusedCloseWarning };
