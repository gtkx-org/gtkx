import type { AdwToastOverlayProps } from "@gtkx/jsx/adw";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import { AdwToastOverlay } from "@gtkx/jsx/adw";
import { useLatestRef, useMergedRef } from "@gtkx/react/internal";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { ToastController, ToastOptions, ToastProviderProps } from "./types.js";

type ToastTarget = {
    register: (overlay: Adw.ToastOverlay) => () => void;
    overlay: () => Adw.ToastOverlay | null;
};

const ToastContext = createContext<ToastTarget | null>(null);

const useToastTarget = (consumer: string): ToastTarget => {
    const target = useContext(ToastContext);

    if (target === null) {
        throw new Error(`${consumer} must be used within a ToastProvider`);
    }

    return target;
};

const buildToast = (options: ToastOptions): Adw.Toast => {
    const { onButtonClicked, onDismissed, ...props } = options;
    const toast = new Adw.Toast(props);

    if (onButtonClicked != null) {
        toast.on("button-clicked", () => {
            onButtonClicked(toast);
        });
    }

    if (onDismissed != null) {
        toast.on("dismissed", () => {
            onDismissed(toast);
        });
    }

    return toast;
};

/**
 * Gives `useToast` in every descendant the {@link ToastOverlay} rendered below it. With several overlays, toasts
 * go to the one mounted last.
 */
function ToastProvider({ overlayRef, children }: ToastProviderProps): ReactNode {
    const [overlays] = useState<Adw.ToastOverlay[]>(() => []);
    const fallback = useLatestRef(overlayRef);
    const target = useMemo<ToastTarget>(
        () => ({
            register: (overlay) => {
                overlays.push(overlay);

                return () => {
                    overlays.splice(overlays.indexOf(overlay), 1);
                };
            },
            overlay: () => overlays.at(-1) ?? fallback.current?.current ?? null,
        }),
        [overlays, fallback],
    );

    return <ToastContext.Provider value={target}>{children}</ToastContext.Provider>;
}

/**
 * Renders an `Adw.ToastOverlay` and registers it with the nearest {@link ToastProvider}, whose `useToast`
 * callers then show their toasts over its content.
 */
function ToastOverlay({ ref, ...props }: AdwToastOverlayProps): ReactNode {
    const { register } = useToastTarget("ToastOverlay");
    const unregister = useRef<(() => void) | null>(null);
    const attach = useCallback(
        (overlay: Adw.ToastOverlay | null) => {
            unregister.current?.();
            unregister.current = overlay === null ? null : register(overlay);
        },
        [register],
    );

    return <AdwToastOverlay ref={useMergedRef(ref, attach)} {...props} />;
}

/** Returns a {@link ToastController} that shows and dismisses toasts on the nearest provider's overlay. */
function useToast(): ToastController {
    const target = useToastTarget("useToast");

    return useMemo<ToastController>(
        () => ({
            show: (options?: ToastOptions) => {
                const toast = buildToast(options ?? {});
                target.overlay()?.addToast(toast);

                return toast;
            },
            dismissAll: () => {
                target.overlay()?.dismissAll();
            },
        }),
        [target],
    );
}

export { ToastOverlay, ToastProvider, useToast };
