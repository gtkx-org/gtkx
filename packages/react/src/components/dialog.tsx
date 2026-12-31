import type * as Gtk from "@gtkx/gi/gtk";
import * as Adw from "@gtkx/gi/adw";
import { type ReactNode, use, useCallback, useState } from "react";
import type { Props } from "../reconciler/registry.js";
import { useDismissalWatch, useRefusedCloseWarning } from "../hooks/use-dismissal.js";
import { useLatestRef } from "../hooks/use-latest-ref.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { type ParentWindow, ParentWindowContext, useParentWindow, useRootWindow } from "../hooks/use-parent-window.js";
import { type Present, type PresentedProps, usePresentedInstance } from "../hooks/use-presented-instance.js";
import { closeDialog, presentDialog } from "../reconciler/closing-dialogs.js";
import { describeElement, getTypeName } from "../utils/dismissal.js";
import {
    closeDialogBase,
    createDialogBase,
    type DialogBase,
    DialogBaseContext,
    onceOpen,
    openDialogBase,
} from "./dialog-base.js";
import { nameComponent, type NamedComponent } from "./named-component.js";
import { createPortaledComponent } from "./portaled.js";
import { withToastTarget } from "./toast-host.js";

type DialogComponentProps = PresentedProps<Adw.Dialog> & { parent?: Gtk.Widget | null | undefined };
type PresentedDialogProps = PresentedProps<Adw.Dialog> & { present: Present<Adw.Dialog> | null };
type DialogTarget = { window: ParentWindow; outer: DialogBase | null; isAwaited: boolean };
type Presentation = { window: ParentWindow; moves: number };

const CLOSING_ANSWERS = ["onClosed", "onResponse"];

const usePresentDialog = (base: DialogBase, outer: DialogBase | null, window: ParentWindow): Present<Adw.Dialog> => {
    const targetRef = useLatestRef({ outer, window });

    return useCallback(
        (dialog: Adw.Dialog) => {
            const { outer } = targetRef.current;

            const stopWaiting = onceOpen(outer, () => {
                const parent = targetRef.current.window ?? outer?.window ?? null;
                presentDialog(dialog, parent);
                openDialogBase(base, parent);
            });

            return () => {
                stopWaiting();
                closeDialogBase(base);
                closeDialog(dialog);
            };
        },
        [base, targetRef],
    );
};

const useDialogTarget = (parent: Gtk.Widget | null | undefined, dialog: Adw.Dialog | null): DialogTarget => {
    const nearest = use(ParentWindowContext);
    const outer = use(DialogBaseContext);
    const window = useRootWindow(parent);

    if (parent != null) {
        return { window, outer: null, isAwaited: false };
    }

    const isAwaited = parent === null && dialog === null;

    return { window: isAwaited ? null : nearest, outer, isAwaited };
};

const usePresentation = (target: ParentWindow): Presentation => {
    const [presentation, setPresentation] = useState<Presentation>({ window: target, moves: 0 });
    const { window, moves } = presentation;
    const isFound = target === undefined ? window === null : target !== null && target !== window;

    if (isFound) {
        setPresentation({ window: target, moves: window === null ? moves : moves + 1 });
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
    const useNativeProps = process.env.NODE_ENV === "production" ? useDialogCloseRequests : useDialogCloseWarnings;

    const PresentedDialog = ({ ref, present, ...props }: PresentedDialogProps): ReactNode => {
        const { instance, hostProps } = usePresentedInstance(ref, present);

        return Component({ ...hostProps, ...useNativeProps(instance, props) });
    };

    const DialogOverWindow = ({ ref, parent, ...props }: DialogComponentProps): ReactNode => {
        const [dialog, setDialog] = useState<Adw.Dialog | null>(null);
        const mergedRef = useMergedRef<Adw.Dialog>(ref, setDialog);
        const { window: target, outer, isAwaited } = useDialogTarget(parent, dialog);
        const { window, moves } = usePresentation(target);
        const [base] = useState(createDialogBase);
        const present = usePresentDialog(base, outer, window);
        const isAway = outer !== null && target === null && window !== null;

        if (parent != null && window === null) {
            return null;
        }

        return (
            <DialogBaseContext value={base}>
                <ParentWindowContext value={isAway ? null : window}>
                    <PresentedDialog
                        key={moves}
                        ref={mergedRef}
                        present={isAwaited || isAway ? null : present}
                        {...props}
                    />
                </ParentWindowContext>
            </DialogBaseContext>
        );
    };

    return createPortaledComponent(nameComponent(DialogOverWindow, Component.displayName));
};

const createPreferencesDialogComponent = (Component: NamedComponent<Props>): NamedComponent<DialogComponentProps> =>
    createDialogComponent(withToastTarget(Component));

export { createDialogComponent, createPreferencesDialogComponent };
