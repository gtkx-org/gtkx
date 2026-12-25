import type { SignalHandler } from "@gtkx/runtime";
import * as Adw from "@gtkx/gi/adw";
import { useDismissalWatch } from "../hooks/use-dismissal.js";
import { createPresentedComponent, type PresentedProps } from "../hooks/use-presented-instance.js";
import { useProperty } from "../hooks/use-property.js";
import { useSignal } from "../hooks/use-signal.js";
import type { Props } from "../reconciler/registry.js";
import { isApplyingWrite } from "../reconciler/signals.js";
import { closeSubpage, isClosedSubpage, openSubpage } from "../reconciler/subpages.js";
import { describeElement, getTypeName } from "../utils/dismissal.js";
import type { NamedComponent } from "./named-component.js";

const useOpenSubpage = (): ((page: Adw.NavigationPage) => void) => openSubpage;

const usePoppedHandler = (page: Adw.NavigationPage | null, { onPopped, ...props }: Props): Props => {
    const parent = useProperty(typeof onPopped === "function" ? page : null, "parent");

    useSignal(parent instanceof Adw.NavigationView ? parent : null, "popped", (popped) => {
        if (popped === page && !isApplyingWrite()) {
            (onPopped as SignalHandler)(page);
        }
    });

    return props;
};

const usePoppedWarnings = (page: Adw.NavigationPage | null, props: Props): Props => {
    useDismissalWatch(page, "hidden", page === null ? "" : `${getTypeName(page)}:popped`, () =>
        page === null || !isClosedSubpage(page)
            ? null
            : `${describeElement(page, props)} was closed, but the app still renders it, so it cannot be shown again ` +
              "until the app stops rendering it. Stop rendering it from onPopped.",
    );

    return usePoppedHandler(page, props);
};

const createNavigationPageComponent = (
    Component: NamedComponent<Props>,
): NamedComponent<PresentedProps<Adw.NavigationPage>> =>
    createPresentedComponent<Adw.NavigationPage>(Component, {
        usePresent: useOpenSubpage,
        dismiss: closeSubpage,
        useNativeProps: process.env.NODE_ENV === "production" ? usePoppedHandler : usePoppedWarnings,
    });

/** @internal */
export { createNavigationPageComponent };
