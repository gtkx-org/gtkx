import { type ReactNode, type Ref, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { Props } from "../reconciler/registry.js";
import { nameComponent, type NamedComponent } from "../components/named-component.js";
import { useMergedRef } from "./use-merged-refs.js";

type PresentedProps<T> = {
    ref?: Ref<T | null> | undefined;
};

type Present<T> = (instance: T) => void;

type PresentedOptions<T> = {
    usePresent: (props: Props, instance: T | null) => Present<T> | null;
    dismiss?: (instance: T) => void;
    wrap?: (element: ReactNode, instance: T | null) => ReactNode;
    useNativeProps?: (instance: T | null, props: Props) => Props;
};

const useRenderedProps = (_instance: unknown, props: Props): Props => props;

const usePresentedInstance = <T,>(
    ref: Ref<T | null> | undefined,
    { usePresent, dismiss }: PresentedOptions<T>,
    props: Props,
): [T | null, Ref<T>] => {
    const [instance, setInstance] = useState<T | null>(null);
    const instanceRef = useRef<T | null>(null);
    const present = usePresent(props, instance);

    const attach = useCallback((attached: T | null) => {
        instanceRef.current = attached;
        setInstance(attached);
    }, []);

    useLayoutEffect(() => {
        const { current } = instanceRef;

        if (present === null || current === null) {
            return;
        }

        present(current);

        return () => {
            dismiss?.(current);
        };
    }, [present, dismiss]);

    return [instance, useMergedRef<T>(ref, attach)];
};

const createPresentedComponent = <T,>(
    Component: NamedComponent<Props>,
    options: PresentedOptions<T>,
): NamedComponent<PresentedProps<T>> => {
    const useNativeProps = options.useNativeProps ?? useRenderedProps;

    const PresentedComponent = ({ ref, ...rest }: PresentedProps<T>): ReactNode => {
        const [instance, mergedRef] = usePresentedInstance(ref, options, rest);
        const nativeProps = useNativeProps(instance, rest);
        const element = Component({ ref: mergedRef, ...nativeProps });

        return options.wrap ? options.wrap(element, instance) : element;
    };

    return nameComponent(PresentedComponent, Component.displayName);
};

export { createPresentedComponent, type PresentedProps };
