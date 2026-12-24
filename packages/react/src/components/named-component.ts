import type { ReactNode } from "react";

/** The component of an element. A factory that wraps it calls it instead of rendering it, so both stay one component. */
type NamedComponent<P> = {
    (props: P): ReactNode;
    displayName?: string | undefined;
};

/** Gives a component the name that React DevTools shows for it. */
const nameComponent = <P>(component: NamedComponent<P>, name: string | undefined): NamedComponent<P> => {
    if (process.env.NODE_ENV !== "production") {
        component.displayName = name;
    }

    return component;
};

export { nameComponent, type NamedComponent };
