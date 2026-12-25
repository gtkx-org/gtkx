import type * as Adw from "@gtkx/gi/adw";
import { type Context, createContext, type RefObject, useMemo } from "react";
import { useLatestRef } from "./use-latest-ref.js";

type OverlayRef = RefObject<Adw.ToastOverlay | null>;

/** Where the toasts raised in a part of the tree appear. */
type ToastTarget = {
    /** Adds an overlay, which takes the toasts until the function returned is called or a later one is added. */
    mount: (overlayRef: OverlayRef) => () => void;
    overlay: () => Adw.ToastOverlay | null;
    hasUnmounted: () => boolean;
};

const ToastContext: Context<ToastTarget | null> = createContext<ToastTarget | null>(null);

/** Returns a target whose toasts appear in the overlay mounted last, or in that of `fallback` while none is mounted. */
const useToastHost = (fallback: () => Adw.ToastOverlay | null, hasUnmounted: () => boolean): ToastTarget => {
    const fallbackRef = useLatestRef(fallback);
    const hasUnmountedRef = useLatestRef(hasUnmounted);

    return useMemo(() => {
        const mounted: OverlayRef[] = [];

        return {
            mount: (overlayRef) => {
                mounted.push(overlayRef);

                return () => {
                    mounted.splice(mounted.indexOf(overlayRef), 1);
                };
            },
            overlay: () =>
                mounted.findLast((overlayRef) => overlayRef.current !== null)?.current ?? fallbackRef.current(),
            hasUnmounted: () => hasUnmountedRef.current(),
        };
    }, [fallbackRef, hasUnmountedRef]);
};

export { ToastContext, type ToastTarget, useToastHost };
