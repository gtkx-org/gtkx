import type * as Gtk from "@gtkx/gi/gtk";
import { use } from "react";
import type { PresentedProps } from "../hooks/use-presented-instance.js";
import type { Props } from "../reconciler/registry.js";
import type { NamedComponent } from "./named-component.js";
import { ApplicationContext } from "../hooks/use-application.js";
import { createPortaledComponent } from "./portaled.js";
import { createPresentedWindowComponent } from "./window.js";

const useWindowApplication = (): Gtk.Application => {
    const application = use(ApplicationContext);

    if (!application) {
        throw new Error(
            "Application windows must be rendered inside an application element such as <AdwApplication>, which they register with",
        );
    }

    return application;
};

const createApplicationWindowComponent = (
    Component: NamedComponent<Props>,
): NamedComponent<PresentedProps<Gtk.Window>> =>
    createPortaledComponent(createPresentedWindowComponent(Component), useWindowApplication);

/** @internal */
export { createApplicationWindowComponent };
