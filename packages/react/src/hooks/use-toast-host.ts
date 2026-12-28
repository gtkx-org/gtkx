import type * as Adw from "@gtkx/gi/adw";
import { type Context, createContext, type RefObject, useMemo } from "react";
import { useLatestRef } from "./use-latest-ref.js";

type OverlayRef = RefObject<Adw.ToastOverlay | null>;

type ToastTarget = {
    mount: (overlayRef: OverlayRef) => () => void;
    overlay: () => Adw.ToastOverlay | null;
    hasUnmounted: () => boolean;
};

const ToastContext: Context<ToastTarget | null> = createContext<ToastTarget | null>(null);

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
