import type * as Gtk from "@gtkx/gi/gtk";
import { createElement, type ReactNode, type ReactPortal } from "react";
import type { Container } from "../reconciler/render-root.js";
import { rootElement } from "../reconciler/root-element.js";
import { createPortal } from "../reconciler/root.js";
import { Prop } from "./element.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

const useRootContainer = (): Container => rootElement;

const createPortaledComponent = <P,>(
    Component: NamedComponent<P>,
    useContainer: () => Container = useRootContainer,
): NamedComponent<P> => {
    const PortaledComponent = (props: P): ReactNode => createPortal(Component(props), useContainer());

    return nameComponent(PortaledComponent, Component.displayName);
};

const createSlotPortal = (slot: string, children: ReactNode, widget: Gtk.Widget, key: string): ReactPortal =>
    createPortal(createElement(Prop, { propName: slot }, children), widget, key);

export { createPortaledComponent, createSlotPortal };
