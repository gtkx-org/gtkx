import * as Adw from "@gtkx/gi/adw";
import { type ReactNode, type Ref, use, useRef } from "react";
import type { Props } from "../reconciler/registry.js";
import type { PreferencesHost } from "../reconciler/subpages.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { ToastContext, useToastHost } from "../hooks/use-toast-host.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

/** The overlay that `addToast` of `host` shows toasts in, which `host` has as its content. */
const findToastOverlay = (host: PreferencesHost | null): Adw.ToastOverlay | null => {
    const content = host instanceof Adw.PreferencesDialog ? host.getChild() : host?.getContent();

    return content instanceof Adw.ToastOverlay ? content : null;
};

/**
 * Makes the toasts raised inside a preferences dialog or window appear in it. Those raised once it has closed go where
 * they would without it.
 */
const withToastTarget = (Component: NamedComponent<Props>): NamedComponent<Props> => {
    const ToastHost = ({ ref, children, ...props }: Props): ReactNode => {
        const hostRef = useRef<PreferencesHost | null>(null);
        const outer = use(ToastContext);
        const target = useToastHost(
            () => findToastOverlay(hostRef.current) ?? outer?.overlay() ?? null,
            () => outer?.hasUnmounted() ?? true,
        );

        return Component({
            ...props,
            ref: useMergedRef(ref as Ref<PreferencesHost> | undefined, hostRef),
            children: <ToastContext value={target}>{children as ReactNode}</ToastContext>,
        });
    };

    return nameComponent(ToastHost, Component.displayName);
};

export { withToastTarget };
