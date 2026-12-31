import * as Gtk from "@gtkx/gi/gtk";
import { type ReactNode, use, useCallback, useLayoutEffect, useState } from "react";
import type { PresentedProps } from "../hooks/use-presented-instance.js";
import type { Props } from "../reconciler/registry.js";
import { ApplicationContext } from "../hooks/use-application.js";
import { useDismissalWatch } from "../hooks/use-dismissal.js";
import { useLatestRef } from "../hooks/use-latest-ref.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { ParentWindowContext } from "../hooks/use-parent-window.js";
import { describeElement, getTypeName } from "../utils/dismissal.js";
import { createDialogBase, DialogBaseContext, openDialogBase } from "./dialog-base.js";
import { nameComponent, type NamedComponent } from "./named-component.js";
import { createPortaledComponent } from "./portaled.js";
import { withToastTarget } from "./toast-host.js";

type WindowComponentProps = PresentedProps<Gtk.Window> & {
    application?: Gtk.Application | null | undefined;
    transientFor?: Gtk.Window | null | undefined;
};

const mountedWindows: WeakSet<Gtk.Window> = new WeakSet();

const usePresentWindow = (props: Props): ((window: Gtk.Window) => void) => {
    const propsRef = useLatestRef(props);

    return useCallback(
        (window: Gtk.Window) => {
            const { visible, defaultVisible } = propsRef.current;
            const isMounting = !mountedWindows.has(window);
            mountedWindows.add(window);

            if (isMounting ? (visible ?? defaultVisible) !== false : window.getVisible()) {
                window.present();
            }
        },
        [propsRef],
    );
};

const toplevelWindows = (): Gtk.Window[] => {
    const toplevels = Gtk.Window.getToplevels();
    const windows: Gtk.Window[] = [];

    for (let position = 0; position < toplevels.getNItems(); position += 1) {
        const window = toplevels.getItem(position);

        if (window instanceof Gtk.Window) {
            windows.push(window);
        }
    }

    return windows;
};

const staleWindowMessage = (window: Gtk.Window, props: Props): string | null => {
    const toplevels = toplevelWindows();

    if (toplevels.includes(window)) {
        return !window.getVisible() && props.visible === true
            ? `${describeElement(window, props)} was hidden by a close request while the app still passes ` +
                  "visible={true}. Set visible to false from onCloseRequest, or stop rendering the window there."
            : null;
    }

    return toplevels.some((other) => other.getVisible())
        ? `${describeElement(window, props)} was closed while the app still renders it, so GTK destroyed it. It ` +
              "can be shown again, but GTK no longer counts it among the toplevel windows or its application's " +
              "windows. Render it with visible under future.v3ControlledRestore, which keeps it open until the app " +
              "renders visible={false}, or handle onCloseRequest and stop rendering it there; return true to keep it " +
              "open."
        : null;
};

const useRenderedProps = (_window: Gtk.Window | null, props: Props): Props => props;

const useWindowCloseWarnings = (window: Gtk.Window | null, props: Props): Props => {
    useDismissalWatch(window, "unmap", window === null ? "" : `${getTypeName(window)}:closed`, () =>
        window === null ? null : staleWindowMessage(window, props),
    );

    return props;
};

const createPresentedWindowComponent = (
    Component: NamedComponent<Props>,
): NamedComponent<PresentedProps<Gtk.Window>> => {
    const useNativeProps = process.env.NODE_ENV === "production" ? useRenderedProps : useWindowCloseWarnings;

    const PresentedWindow = ({ ref, ...props }: PresentedProps<Gtk.Window>): ReactNode => {
        const [window, setWindow] = useState<Gtk.Window | null>(null);
        const [dialogBase] = useState(createDialogBase);
        const mergedRef = useMergedRef<Gtk.Window>(ref, setWindow);
        const present = usePresentWindow(props);
        const nativeProps = useNativeProps(window, props);

        const runOnCommit = useCallback(
            (mounted: Gtk.Window) => {
                openDialogBase(dialogBase, mounted);
            },
            [dialogBase],
        );

        useLayoutEffect(() => {
            if (window !== null) {
                present(window);
            }
        }, [window, present]);

        return (
            <DialogBaseContext value={dialogBase}>
                <ParentWindowContext value={window}>
                    {Component({ ref: mergedRef, runOnCommit, ...nativeProps })}
                </ParentWindowContext>
            </DialogBaseContext>
        );
    };

    return nameComponent(PresentedWindow, Component.displayName);
};

const withWindowDefaults = (Component: NamedComponent<WindowComponentProps>): NamedComponent<WindowComponentProps> => {
    const WindowDefaults = (props: WindowComponentProps): ReactNode => {
        const application = use(ApplicationContext);
        const parent = use(ParentWindowContext);
        const hasDefaultApplication = props.application === undefined && application !== null;
        const hasDefaultParent = props.transientFor === undefined && parent != null;

        return Component({
            ...props,
            ...(hasDefaultApplication ? { application } : {}),
            ...(hasDefaultParent ? { transientFor: parent } : {}),
        });
    };

    return nameComponent(WindowDefaults, Component.displayName);
};

const createWindowComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createPortaledComponent(withWindowDefaults(createPresentedWindowComponent(Component)));

const createPreferencesWindowComponent = (Component: NamedComponent<Props>): NamedComponent<object> =>
    createWindowComponent(withToastTarget(Component));

export { createPresentedWindowComponent };
export { createPreferencesWindowComponent, createWindowComponent };
