import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { type ReactNode, useCallback, useState } from "react";
import type { Props } from "../reconciler/registry.js";
import { useDismissalWatch, useRefusedCloseWarning } from "../hooks/use-dismissal.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { ParentWindowContext, useParentWindow } from "../hooks/use-parent-window.js";
import { createPresentedComponent, type PresentedProps } from "../hooks/use-presented-instance.js";
import { useProperty } from "../hooks/use-property.js";
import { closeDialog, presentDialog } from "../reconciler/closing-dialogs.js";
import { describeElement, getTypeName } from "../utils/dismissal.js";
import { nameComponent, type NamedComponent } from "./named-component.js";
import { createPortaledComponent } from "./portaled.js";
import { withToastTarget } from "./toast-host.js";

type DialogComponentProps = PresentedProps<Adw.Dialog> & { parent?: Gtk.Widget | null | undefined };
type Presentation = { window: Gtk.Window | null; moves: number };

const CLOSING_ANSWERS = ["onClosed", "onResponse"];

const usePresentDialog = (): ((dialog: Adw.Dialog) => void) => {
    const parent = useParentWindow();

    return useCallback(
        (dialog: Adw.Dialog) => {
            presentDialog(dialog, parent);
        },
        [parent],
    );
};

const useTargetWindow = (parent: Gtk.Widget | null | undefined): Gtk.Window | null => {
    const nearest = useParentWindow();
    const root = useProperty(parent, "root");

    if (parent == null) {
        return nearest;
    }

    return root instanceof Gtk.Window ? root : null;
};

const usePresentation = (target: Gtk.Window | null, dialog: Adw.Dialog | null): Presentation => {
    const [presentation, setPresentation] = useState<Presentation>({ window: target, moves: 0 });
    const { window, moves } = presentation;

    if (target !== null && target !== window) {
        const isShown = window !== null || (dialog !== null && dialog.getRoot() !== null);
        setPresentation({ window: target, moves: isShown ? moves + 1 : moves });
    }

    return presentation;
};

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

    const DialogOverWindow = ({ parent, ref, ...props }: DialogComponentProps): ReactNode => {
        const target = useTargetWindow(parent);
        const [dialog, setDialog] = useState<Adw.Dialog | null>(null);
        const mergedRef = useMergedRef<Adw.Dialog>(ref, setDialog);
        const { window, moves } = usePresentation(target, dialog);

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

export { createDialogComponent, createPreferencesDialogComponent };
