import type * as Gtk from "@gtkx/gi/gtk";
import { Fragment, type ReactNode, useCallback, useInsertionEffect } from "react";
import type { GtkCallbackActionElementProps, GtkShortcutTriggerElementProps } from "../prop-types.js";
import type { Props } from "../reconciler/registry.js";
import { useLatestRef } from "../hooks/use-latest-ref.js";
import { dispatchEvent } from "../reconciler/host-config.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

const ignoreShortcut: Gtk.ShortcutFunc = () => false;

const createCallbackActionComponent = (
    Component: NamedComponent<Props>,
): NamedComponent<GtkCallbackActionElementProps> => {
    const CallbackAction = ({ callback, ...props }: GtkCallbackActionElementProps): ReactNode => {
        const callbackRef = useLatestRef(callback);

        const handleShortcut = useCallback<Gtk.ShortcutFunc>(
            (widget, args) => dispatchEvent(() => callbackRef.current(widget, args)),
            [callbackRef],
        );

        useInsertionEffect(
            () => () => {
                callbackRef.current = ignoreShortcut;
            },
            [callbackRef],
        );

        return Component({ ...props, callback: handleShortcut });
    };

    return nameComponent(CallbackAction, Component.displayName);
};

const createShortcutTriggerComponent = (
    Component: NamedComponent<Props>,
): NamedComponent<GtkShortcutTriggerElementProps> => {
    const ShortcutTrigger = (props: GtkShortcutTriggerElementProps): ReactNode => (
        <Fragment key={props.accelerator}>{Component(props)}</Fragment>
    );

    return nameComponent(ShortcutTrigger, Component.displayName);
};

export { createCallbackActionComponent, createShortcutTriggerComponent };
