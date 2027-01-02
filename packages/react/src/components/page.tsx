import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import { future } from "virtual:gtkx-config";
import type { Props } from "../reconciler/registry.js";
import { createElementComponent } from "./element.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

const PageContainer = createElementComponent<{ children: ReactNode }>("AdwBin", Adw.Bin);

const createPageComponent = (Component: NamedComponent<Props>): NamedComponent<Props> => {
    if (!future.v3PageContainers) {
        return Component;
    }

    const Page = (props: Props): ReactNode =>
        Component({ ...props, children: <PageContainer>{props.children as ReactNode}</PageContainer> });

    return nameComponent(Page, Component.displayName);
};

export { createPageComponent };
