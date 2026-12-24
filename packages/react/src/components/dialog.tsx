import * as Adw from "@gtkx/gi/adw";
import { type ReactNode, useCallback, useState } from "react";
import { useDismissalWatch, useRefusedCloseWarning } from "../hooks/use-dismissal.js";
import { ParentWindowContext, useParentWindow } from "../hooks/use-parent-window.js";
import { createPresentedComponent, type PresentedProps } from "../hooks/use-presented-instance.js";
import type { Props } from "../reconciler/registry.js";
import { applyMutation } from "../reconciler/signals.js";
import { describeElement, getTypeName } from "../utils/dismissal.js";
import { nameComponent, type NamedComponent } from "./named-component.js";
import { createPortaledComponent } from "./portaled.js";

type DialogComponentProps = PresentedProps<Adw.Dialog>;

const closeDialog = (dialog: Adw.Dialog): void => {
    applyMutation(() => {
        dialog.forceClose();
    });
};

const usePresentDialog = (): ((dialog: Adw.Dialog) => void) => {
    const parent = useParentWindow();

    return useCallback(
        (dialog: Adw.Dialog) => {
            dialog.present(parent);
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
     * second one.
     */
    const DialogOverWindow = (props: DialogComponentProps): ReactNode => {
        const parent = useParentWindow();
        const [{ window, moves }, setPresentation] = useState({ window: parent, moves: 0 });

        if (parent !== null && parent !== window) {
            setPresentation({ window: parent, moves: window === null ? moves : moves + 1 });
        }

        return (
            <ParentWindowContext value={window}>
                <PresentedDialog key={moves} {...props} />
            </ParentWindowContext>
        );
    };

    return createPortaledComponent(nameComponent(DialogOverWindow, Component.displayName));
};

/** @internal */
export { createDialogComponent };
