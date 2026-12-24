import { type ReactNode, type Ref, useLayoutEffect, useState } from "react";
import type { Props } from "../reconciler/registry.js";
import { nameComponent, type NamedComponent } from "../components/named-component.js";
import { useMergedRef } from "./use-merged-refs.js";

type PresentedProps<T> = {
    ref?: Ref<T | null> | undefined;
};

type PresentedOptions<T> = {
    usePresent: (props: Props) => (instance: T) => void;
    dismiss?: (instance: T) => void;
    wrap?: (element: ReactNode, instance: T | null) => ReactNode;
    useNativeProps?: (instance: T | null, props: Props) => Props;
};

const useRenderedProps = (_instance: unknown, props: Props): Props => props;

const usePresentedInstance = <T,>(
    ref: Ref<T | null> | undefined,
    present: (instance: T) => void,
    dismiss: ((instance: T) => void) | undefined,
): [T | null, Ref<T>] => {
    const [instance, setInstance] = useState<T | null>(null);
    const mergedRef = useMergedRef<T>(ref, setInstance);

    useLayoutEffect(() => {
        if (!instance) {
            return;
        }

        present(instance);

        return () => {
            dismiss?.(instance);
        };
    }, [instance, present, dismiss]);

    return [instance, mergedRef];
};

const createPresentedComponent = <T,>(
    Component: NamedComponent<Props>,
    options: PresentedOptions<T>,
): NamedComponent<PresentedProps<T>> => {
    const useNativeProps = options.useNativeProps ?? useRenderedProps;

    const PresentedComponent = ({ ref, ...rest }: PresentedProps<T>): ReactNode => {
        const present = options.usePresent(rest);
        const [instance, mergedRef] = usePresentedInstance(ref, present, options.dismiss);
        const nativeProps = useNativeProps(instance, rest);
        const element = Component({ ref: mergedRef, ...nativeProps });

        return options.wrap ? options.wrap(element, instance) : element;
    };

    return nameComponent(PresentedComponent, Component.displayName);
};

export { createPresentedComponent, type PresentedProps };
