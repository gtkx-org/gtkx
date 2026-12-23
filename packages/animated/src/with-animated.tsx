import type { Lookup } from "@react-spring/types";
import { commitSync, flushStyles, useMergedRef } from "@gtkx/react/internal";
import { drain, isDeepEqual } from "@gtkx/utils";
import {
    addFluidObserver,
    type FluidEvent,
    type FluidValue,
    getFluidValue,
    hasFluidValue,
    raf,
    removeFluidObserver,
    useForceUpdate,
} from "@react-spring/shared";
import { type ElementType, type ReactNode, type Ref, type RefObject, useLayoutEffect, useRef } from "react";
import type { AnimatedComponent } from "./types.js";
import { didApplyAnimatedValues } from "./apply-animated-values.js";
import { trackReducedMotion } from "./reduced-motion.js";

type AnimatedInput = { ref?: Ref<object> | undefined; [key: string]: unknown };
type Wrappable = Exclude<ElementType, string>;

const STYLE_PROP = "style";
const cache: WeakMap<object, AnimatedComponent<Wrappable>> = new WeakMap();
const rerenders: Set<() => void> = new Set();

const getDisplayName = (component: Wrappable): string => {
    const { displayName, name } = component as { displayName?: unknown; name?: unknown };

    if (typeof displayName === "string" && displayName !== "") {
        return displayName;
    }

    return typeof name === "string" && name !== "" ? name : "Anonymous";
};

const isFluidProp = (value: unknown): boolean => hasFluidValue(value) || isFluidArray(value);

const isBlock = (value: unknown): value is Lookup =>
    typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

function isFluidArray(value: unknown): value is unknown[] {
    return Array.isArray(value) && value.some(isFluidProp);
}

function isFluidStyle(value: unknown): value is Lookup {
    return isBlock(value) && Object.values(value).some((item) => hasFluidValue(item) || isFluidStyle(item));
}

function resolveStyle(style: Lookup): Lookup {
    const resolved: Lookup = {};

    for (const name in style) {
        const value: unknown = style[name];
        const next: unknown = isFluidStyle(value) ? resolveStyle(value) : getFluidValue(value);
        resolved[name] = next;
    }

    return resolved;
}

function resolveValue(value: unknown): unknown {
    return isFluidArray(value) ? value.map(resolveValue) : getFluidValue(value);
}

const isFluidNamed = (name: string, value: unknown): boolean =>
    isFluidProp(value) || (name === STYLE_PROP && isFluidStyle(value));

const resolveNamed = (name: string, value: unknown): unknown =>
    name === STYLE_PROP && isFluidStyle(value) ? resolveStyle(value) : resolveValue(value);

const resolveProps = (props: Lookup, isAnimatedOnly: boolean): Lookup => {
    const resolved: Lookup = {};

    for (const name in props) {
        const value: unknown = props[name];

        if (isFluidNamed(name, value)) {
            resolved[name] = resolveNamed(name, value);
        } else if (!isAnimatedOnly) {
            resolved[name] = value;
        }
    }

    return resolved;
};

function collectEach(items: unknown[], dependencies: Set<FluidValue>): void {
    for (const item of items) {
        collectDependencies(item, dependencies);
    }
}

function collectDependencies(value: unknown, dependencies: Set<FluidValue>): void {
    if (hasFluidValue(value)) {
        dependencies.add(value);
    } else if (isFluidArray(value)) {
        collectEach(value, dependencies);
    } else if (isFluidStyle(value)) {
        collectEach(Object.values(value), dependencies);
    }
}

const collectNamed = (name: string, value: unknown, dependencies: Set<FluidValue>): void => {
    if (isFluidNamed(name, value)) {
        collectDependencies(value, dependencies);
    }
};

const getDependencies = (props: Lookup): Set<FluidValue> => {
    const dependencies: Set<FluidValue> = new Set();

    for (const name in props) {
        collectNamed(name, props[name], dependencies);
    }

    return dependencies;
};

const collectChanges = (values: Lookup, applied: Lookup): Lookup => {
    const changes: Lookup = {};

    for (const name in values) {
        const value: unknown = values[name];

        if (!isDeepEqual(value, applied[name])) {
            changes[name] = value;
            applied[name] = value;
        }
    }

    return changes;
};

const collectRendered = (rendered: Lookup, previous: Lookup, applied: Lookup): void => {
    for (const name in rendered) {
        const value: unknown = rendered[name];

        if (!Object.is(value, previous[name])) {
            applied[name] = value;
        }
    }
};

/** Commits the re-renders and loads the styles that a frame's writes ask for, before GTK lays out and paints it. */
const finishFrame = (): void => {
    if (rerenders.size > 0) {
        commitSync(() => {
            drain(rerenders, (rerender) => {
                rerender();
            });
        });
    }

    flushStyles();
};

const observe = (observer: PropsObserver): void => {
    for (const dependency of observer.dependencies) {
        addFluidObserver(dependency, observer);
    }
};

const unobserve = (observer: PropsObserver): void => {
    for (const dependency of observer.dependencies) {
        removeFluidObserver(dependency, observer);
    }

    raf.cancel(observer.update);
};

const useObserver = (observer: PropsObserver): void => {
    useLayoutEffect(() => {
        observe(observer);

        return () => {
            unobserve(observer);
        };
    });
};

const useCommitSync = (
    instanceRef: RefObject<object | null>,
    appliedRef: RefObject<Lookup>,
    props: Lookup,
    rendered: Lookup,
): void => {
    const renderedRef = useRef<Lookup>({});

    useLayoutEffect(() => {
        collectRendered(rendered, renderedRef.current, appliedRef.current);
        renderedRef.current = rendered;
        trackReducedMotion();
        const instance = instanceRef.current;

        if (instance === null) {
            return;
        }

        didApplyAnimatedValues(instance, collectChanges(resolveProps(props, false), appliedRef.current));
    });
};

const useAnimatedUpdate = (
    instanceRef: RefObject<object | null>,
    appliedRef: RefObject<Lookup>,
    props: Lookup,
): (() => void) => {
    const forceUpdate = useForceUpdate();

    return () => {
        const instance = instanceRef.current;
        const isApplied =
            instance !== null &&
            didApplyAnimatedValues(instance, collectChanges(resolveProps(props, true), appliedRef.current));

        if (!isApplied) {
            rerenders.add(forceUpdate);
        }

        raf.onFinish(finishFrame);
    };
};

/* TODO: Keep the ref-compatible host until React Spring supports ordinary React 19 function refs.
 * https://github.com/gtkx-org/gtkx/issues/729
 */
const createAnimatedComponent = (Component: Wrappable): AnimatedComponent<Wrappable> => {
    const Animated = ({ ref: givenRef, ...props }: AnimatedInput): ReactNode => {
        const instanceRef = useRef<object | null>(null);
        const appliedRef = useRef<Lookup>({});
        const ref = useMergedRef(givenRef, instanceRef);
        const rendered = resolveProps(props, false);
        const update = useAnimatedUpdate(instanceRef, appliedRef, props);
        useObserver(new PropsObserver(update, getDependencies(props)));
        useCommitSync(instanceRef, appliedRef, props, rendered);

        return <Component {...rendered} ref={ref} />;
    };

    Animated.displayName = `Animated(${getDisplayName(Component)})`;

    return Animated as AnimatedComponent<Wrappable>;
};

function withAnimated<T extends Wrappable>(component: T): AnimatedComponent<T> {
    let cached = cache.get(component);

    if (cached === undefined) {
        cached = createAnimatedComponent(component);
        cache.set(component, cached);
    }

    return cached as AnimatedComponent<T>;
}

class PropsObserver {
    readonly update: () => void;

    readonly dependencies: Set<FluidValue>;

    constructor(update: () => void, dependencies: Set<FluidValue>) {
        this.update = update;
        this.dependencies = dependencies;
    }

    eventObserved(event: FluidEvent): void {
        if (event.type === "change") {
            raf.write(this.update);
        }
    }
}

export { withAnimated };
