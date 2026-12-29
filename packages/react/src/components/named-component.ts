import type { ReactNode } from "react";

type NamedComponent<P> = {
    (props: P): ReactNode;
    displayName?: string | undefined;
};

const nameComponent = <P>(component: NamedComponent<P>, name: string | undefined): NamedComponent<P> => {
    if (process.env.NODE_ENV !== "production") {
        component.displayName = name;
    }

    return component;
};

export { nameComponent, type NamedComponent };
