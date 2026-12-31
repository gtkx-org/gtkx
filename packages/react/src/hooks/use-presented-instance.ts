import type * as Gtk from "@gtkx/gi/gtk";
import { type Ref, useCallback, useInsertionEffect, useLayoutEffect, useRef, useState } from "react";
import { isWithinHiddenActivity } from "../reconciler/on-screen.js";
import { useMergedRef } from "./use-merged-refs.js";

type PresentedProps<T> = {
    ref?: Ref<T | null> | undefined;
};

type Present<T> = (instance: T) => () => void;
type Presentation<T> = { present: Present<T>; instance: T; dismiss: () => void };

type PresentedInstance<T> = {
    instance: T | null;
    hostProps: { ref: Ref<T>; runOnCommit: (instance: T) => void };
};

const usePresentedInstance = <T extends Gtk.Widget>(
    ref: Ref<T | null> | undefined,
    present: Present<T> | null,
): PresentedInstance<T> => {
    const [instance, setInstance] = useState<T | null>(null);
    const instanceRef = useRef<T>(null);
    const presentationRef = useRef<Presentation<T>>(null);
    const mergedRef = useMergedRef<T>(ref, useMergedRef<T>(instanceRef, setInstance));

    const dismiss = useCallback(() => {
        presentationRef.current?.dismiss();
        presentationRef.current = null;
    }, []);

    useInsertionEffect(() => dismiss, [dismiss]);

    const presentOnce = useCallback(
        (opening: T | null) => {
            const current = presentationRef.current;

            if (opening === null || present === null) {
                return;
            }

            if (current?.present !== present || current.instance !== opening) {
                dismiss();
                presentationRef.current = { present, instance: opening, dismiss: present(opening) };
            }
        },
        [present, dismiss],
    );

    useLayoutEffect(() => {
        presentOnce(instanceRef.current);

        return dismiss;
    }, [presentOnce, dismiss]);

    const runOnCommit = useCallback(
        (opening: T) => {
            if (!isWithinHiddenActivity(opening)) {
                presentOnce(opening);
            }
        },
        [presentOnce],
    );

    return { instance, hostProps: { ref: mergedRef, runOnCommit } };
};

export { type Present, type PresentedProps, usePresentedInstance };
