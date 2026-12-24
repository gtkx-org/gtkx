import type * as Adw from "@gtkx/gi/adw";
import { useLatestRef } from "@gtkx/react/internal";
import { useCallback, useLayoutEffect, useRef } from "react";

type PresentedDialogs = Map<string, Adw.Dialog>;

/** Records a dialog that opened above the others, and returns a function that forgets it. */
type TrackDialog = (key: string, dialog: Adw.Dialog) => () => void;

const raiseDialogs = (presented: PresentedDialogs, keys: readonly string[]): void => {
    const actual = [...presented.keys()];
    const desired = keys.filter((key) => presented.has(key));
    const index = desired.findIndex((key, position) => key !== actual[position]);

    if (index === -1) {
        return;
    }

    for (const key of desired.slice(index)) {
        const dialog = presented.get(key);

        if (dialog !== undefined) {
            dialog.present(dialog);
            presented.delete(key);
            presented.set(key, dialog);
        }
    }
};

/**
 * Keeps the open dialogs stacked in the order of `keys`, since a dialog always opens above the others while a screen can
 * also be inserted beneath an open one or move to the top.
 */
const useDialogOrder = (keys: readonly string[]): TrackDialog => {
    const presentedRef = useRef<PresentedDialogs>(new Map());
    const keysRef = useLatestRef(keys);
    const order = keys.join("\n");

    useLayoutEffect(() => {
        raiseDialogs(presentedRef.current, keysRef.current);
    }, [order, keysRef]);

    return useCallback(
        (key, dialog) => {
            const presented = presentedRef.current;
            presented.set(key, dialog);
            raiseDialogs(presented, keysRef.current);

            return () => {
                presented.delete(key);
            };
        },
        [keysRef],
    );
};

export { type TrackDialog, useDialogOrder };
