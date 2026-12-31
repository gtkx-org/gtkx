import type { SignalHandler } from "@gtkx/runtime";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import type { Props } from "../reconciler/registry.js";
import { useDismissalWatch } from "../hooks/use-dismissal.js";
import { type PresentedProps, usePresentedInstance } from "../hooks/use-presented-instance.js";
import { useProperty } from "../hooks/use-property.js";
import { useSignal } from "../hooks/use-signal.js";
import { isApplyingWrite } from "../reconciler/signals.js";
import { closeSubpage, isClosedSubpage, openSubpage } from "../reconciler/subpages.js";
import { describeElement, getTypeName } from "../utils/dismissal.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

const presentSubpage = (page: Adw.NavigationPage): (() => void) => {
    openSubpage(page);

    return () => {
        closeSubpage(page);
    };
};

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
): NamedComponent<PresentedProps<Adw.NavigationPage>> => {
    const useNativeProps = process.env.NODE_ENV === "production" ? usePoppedHandler : usePoppedWarnings;

    const PresentedPage = ({ ref, ...props }: PresentedProps<Adw.NavigationPage>): ReactNode => {
        const { instance, hostProps } = usePresentedInstance(ref, presentSubpage);

        return Component({ ...hostProps, ...useNativeProps(instance, props) });
    };

    return nameComponent(PresentedPage, Component.displayName);
};

export { createNavigationPageComponent };
