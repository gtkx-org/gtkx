import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { type ReactNode, useCallback, useState } from "react";
import { useDismissalWatch, useRefusedCloseWarning } from "../hooks/use-dismissal.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { ParentWindowContext, useParentWindow } from "../hooks/use-parent-window.js";
import { createPresentedComponent, type PresentedProps } from "../hooks/use-presented-instance.js";
import { useProperty } from "../hooks/use-property.js";
import { closeDialog, presentDialog } from "../reconciler/closing-dialogs.js";
import type { Props } from "../reconciler/registry.js";
import { describeElement, getTypeName } from "../utils/dismissal.js";
import { nameComponent, type NamedComponent } from "./named-component.js";
import { createPortaledComponent } from "./portaled.js";
import { withToastTarget } from "./toast-host.js";

type DialogComponentProps = PresentedProps<Adw.Dialog> & { parent?: Gtk.Widget | null | undefined };

const usePresentDialog = (): ((dialog: Adw.Dialog) => void) => {
    const parent = useParentWindow();

    return useCallback(
        (dialog: Adw.Dialog) => {
            presentDialog(dialog, parent);
        },
        [parent],
    );
};

const CLOSING_ANSWERS = ["onClosed", "onResponse"];

const isClosing = (props: Props): boolean => CLOSING_ANSWERS.some((name) => typeof props[name] === "function");

const closingHandlers = (dialog: Adw.Dialog): string =>
    dialog instanceof Adw.AlertDialog ? "onClosed or onResponse" : "onClosed";

const refusedCloseMessage = (dialog: Adw.Dialog, props: Props): string =>
    `${describeElement(dialog, props)} was asked to close (its close button or Escape), but nothing handles ` +
    `${closingHandlers(dialog)}, so it stays open. Stop rendering it from onClosed, or set canClose={false} and ` +
    "handle onCloseAttempt.";

const useDialogCloseRequests = (_dialog: Adw.Dialog | null, props: Props): Props => ({
    ...props,
    canClose: props.canClose !== false && isClosing(props),
});

const useDialogCloseWarnings = (dialog: Adw.Dialog | null, props: Props): Props => {
    const isAnswered = isClosing(props) || typeof props.onCloseAttempt === "function";
    const key = dialog === null ? "" : getTypeName(dialog);

    useRefusedCloseWarning(dialog, props.canClose !== false && !isAnswered, `${key}:close-attempt`, () =>
        dialog === null ? "" : refusedCloseMessage(dialog, props),
    );
    const parent = useParentWindow();

    useDismissalWatch(dialog, "closed", `${key}:closed`, () =>
        dialog === null || parent?.getVisible() === false
            ? null
            : `${describeElement(dialog, props)} closed, but the app still renders it, so it cannot be shown again ` +
              `until the app stops rendering it. Stop rendering it from ${closingHandlers(dialog)}.`,
    );

    return useDialogCloseRequests(dialog, props);
};

const createDialogComponent = (Component: NamedComponent<Props>): NamedComponent<DialogComponentProps> => {
    const PresentedDialog = nameComponent(
        createPresentedComponent<Adw.Dialog>(Component, {
            usePresent: usePresentDialog,
            dismiss: closeDialog,
            useNativeProps: process.env.NODE_ENV === "production" ? useDialogCloseRequests : useDialogCloseWarnings,
        }),
        "PresentedDialog",
    );

    /**
     * Creates the dialog again when it moves to another window, because Adwaita cannot present an open dialog over a
     * second one. A dialog given a `parent` that is in no window yet waits until it is in one.
     */
    const DialogOverWindow = ({ parent, ref, ...props }: DialogComponentProps): ReactNode => {
        const nearest = useParentWindow();
        const root = useProperty(parent, "root");
        const target = parent == null ? nearest : root instanceof Gtk.Window ? root : null;
        const [dialog, setDialog] = useState<Adw.Dialog | null>(null);
        const mergedRef = useMergedRef<Adw.Dialog>(ref, setDialog);
        const [{ window, moves }, setPresentation] = useState({ window: target, moves: 0 });

        if (target !== null && target !== window) {
            const isShown = window !== null || (dialog !== null && dialog.getRoot() !== null);
            setPresentation({ window: target, moves: isShown ? moves + 1 : moves });
        }

        if (parent != null && window === null) {
            return null;
        }

        return (
            <ParentWindowContext value={window}>
                <PresentedDialog key={moves} ref={mergedRef} {...props} />
            </ParentWindowContext>
        );
    };

    return createPortaledComponent(nameComponent(DialogOverWindow, Component.displayName));
};

const createPreferencesDialogComponent = (Component: NamedComponent<Props>): NamedComponent<DialogComponentProps> =>
    createDialogComponent(withToastTarget(Component));

/** @internal */
export { createDialogComponent, createPreferencesDialogComponent };
