import * as Gtk from "@gtkx/gi/gtk";
import { type ReactNode, use, useCallback } from "react";
import { ApplicationContext } from "../hooks/use-application.js";
import { useDismissalWatch } from "../hooks/use-dismissal.js";
import { useLatestRef } from "../hooks/use-latest-ref.js";
import { ParentWindowContext } from "../hooks/use-parent-window.js";
import { createPresentedComponent, type PresentedProps } from "../hooks/use-presented-instance.js";
import type { Props } from "../reconciler/registry.js";
import { describeElement, getTypeName } from "../utils/dismissal.js";
import { nameComponent, type NamedComponent } from "./named-component.js";
import { createPortaledComponent } from "./portaled.js";
import { withToastTarget } from "./toast-host.js";

type WindowComponentProps = PresentedProps<Gtk.Window> & {
    application?: Gtk.Application | null | undefined;
    transientFor?: Gtk.Window | null | undefined;
};

const mountedWindows: WeakSet<Gtk.Window> = new WeakSet();

/**
 * Presents the window when it is first mounted, unless the app renders it with `visible={false}`, or without `visible`
 * but with `defaultVisible={false}`. When an `Activity` boundary reveals it later, it is presented again only if the
 * reveal left it visible.
 */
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

const useWindowCloseWarnings = (window: Gtk.Window | null, props: Props): Props => {
    useDismissalWatch(window, "unmap", window === null ? "" : `${getTypeName(window)}:closed`, () =>
        window === null ? null : staleWindowMessage(window, props),
    );

    return props;
};

const createPresentedWindowComponent = (Component: NamedComponent<Props>): NamedComponent<PresentedProps<Gtk.Window>> =>
    createPresentedComponent<Gtk.Window>(Component, {
        usePresent: usePresentWindow,
        ...(process.env.NODE_ENV === "production" ? {} : { useNativeProps: useWindowCloseWarnings }),
        wrap: (element, window) => (
            <ParentWindowContext.Provider value={window}>{element}</ParentWindowContext.Provider>
        ),
    });

const withWindowDefaults = (Component: NamedComponent<WindowComponentProps>): NamedComponent<WindowComponentProps> => {
    const WindowDefaults = (props: WindowComponentProps): ReactNode => {
        const application = use(ApplicationContext);
        const parent = use(ParentWindowContext);
        const hasDefaultApplication = props.application === undefined && application !== null;
        const hasDefaultParent = props.transientFor === undefined && parent !== null;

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
/** @internal */
export { createPreferencesWindowComponent, createWindowComponent };
