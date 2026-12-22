import type { ElementType, ReactNode } from "react";
import type { Props } from "../reconciler/registry.js";
import type { Container } from "../reconciler/render-root.js";
import { rootElement } from "../reconciler/root-element.js";
import { createPortal } from "../reconciler/root.js";

const useRootContainer = (): Container => rootElement;

const createPortaledComponent = (
    Component: ElementType,
    useContainer: () => Container = useRootContainer,
): ((props: unknown) => ReactNode) => {
    const PortaledComponent = (props: unknown): ReactNode =>
        createPortal(<Component {...(props as Props)} />, useContainer());

    if (process.env.NODE_ENV !== "production") {
        PortaledComponent.displayName = typeof Component === "string" ? Component : Component.displayName;
    }

    return PortaledComponent;
};

export { createPortaledComponent };
