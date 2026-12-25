import type { AdwToastOverlayProps } from "@gtkx/jsx/adw";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import { AdwToastOverlay } from "@gtkx/jsx/adw";
import { ToastContext, type ToastTarget, useMergedRef, useToastHost } from "@gtkx/react/internal";
import { createLogger, type Logger } from "@gtkx/utils";
import { useContext, useLayoutEffect, useMemo, useRef } from "react";
import { future } from "virtual:gtkx-config";
import type { ToastController, ToastOptions, ToastProviderProps } from "./types.js";

const log: Logger = createLogger("components");

const useToastTarget = (consumer: string): ToastTarget => {
    const target = useContext(ToastContext);

    if (target === null) {
        throw new Error(`${consumer} must be used within a ToastProvider or an AdwPreferencesDialog`);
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

const reportMissingOverlay = (): void => {
    const message =
        "useToast().show() found no ToastOverlay mounted under its ToastProvider, so the toast is not shown and its " +
        "onButtonClicked and onDismissed never run";

    if (future.v3ToastShowErrors) {
        throw new Error(message);
    }

    if (process.env.NODE_ENV !== "production") {
        log.warn(`${message}. GTKX 3 will throw here; set future.v3ToastShowErrors to throw now.`);
    }
};

/**
 * Gives `useToast` in every descendant the {@link ToastOverlay} rendered below it. With several overlays, toasts
 * go to the one mounted last. A descendant inside an open `AdwPreferencesDialog` shows its toasts in the dialog.
 */
function ToastProvider({ overlayRef, children }: ToastProviderProps): ReactNode {
    const hasUnmounted = useRef(false);
    const target = useToastHost(
        () => overlayRef?.current ?? null,
        () => hasUnmounted.current,
    );

    useLayoutEffect(() => {
        hasUnmounted.current = false;

        return () => {
            hasUnmounted.current = true;
        };
    }, []);

    return <ToastContext.Provider value={target}>{children}</ToastContext.Provider>;
}

/**
 * Renders an `Adw.ToastOverlay` and registers it with the nearest {@link ToastProvider}, or with the
 * `AdwPreferencesDialog` around it when that is nearer. The `useToast` callers there then show their toasts over its
 * content.
 */
function ToastOverlay({ ref, ...props }: AdwToastOverlayProps): ReactNode {
    const { mount } = useToastTarget("ToastOverlay");
    const overlayRef = useRef<Adw.ToastOverlay | null>(null);

    useLayoutEffect(() => mount(overlayRef), [mount]);

    return <AdwToastOverlay ref={useMergedRef(ref, overlayRef)} {...props} />;
}

/**
 * Returns a {@link ToastController} that shows and dismisses toasts on the nearest provider's overlay. A component
 * inside an `AdwPreferencesDialog` shows them in the dialog, and needs no provider there; once the dialog has closed,
 * its toasts go to the provider around it.
 */
function useToast(): ToastController {
    const target = useToastTarget("useToast");

    return useMemo<ToastController>(
        () => ({
            show: (options?: ToastOptions) => {
                const overlay = target.overlay();

                if (overlay === null && !target.hasUnmounted()) {
                    reportMissingOverlay();
                }

                const toast = buildToast(options ?? {});
                overlay?.addToast(toast);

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
