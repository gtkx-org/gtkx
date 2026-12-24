import type { ReactNode } from "react";
import type { Container } from "../reconciler/render-root.js";
import { rootElement } from "../reconciler/root-element.js";
import { createPortal } from "../reconciler/root.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

const useRootContainer = (): Container => rootElement;

const createPortaledComponent = <P,>(
    Component: NamedComponent<P>,
    useContainer: () => Container = useRootContainer,
): NamedComponent<P> => {
    const PortaledComponent = (props: P): ReactNode => createPortal(Component(props), useContainer());

    return nameComponent(PortaledComponent, Component.displayName);
};

export { createPortaledComponent };
