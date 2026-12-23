import type * as GObject from "@gtkx/gi/gobject";
import type {
    Camelized,
    RegisteredPropertyName,
    RegisteredSignalName,
    TypedSignalHandler,
} from "@gtkx/runtime/internal";
import { type AnyClass, getClassType, TYPE_INVALID } from "@gtkx/runtime";
import {
    createElement,
    type ElementType,
    Fragment,
    isValidElement,
    type ReactElement,
    type ReactNode,
    type Ref,
    use,
    useCallback,
    useState,
} from "react";
import { assignRef } from "react-merge-refs";
import type { LazyNode } from "../reconciler/node.js";
import type { Props } from "../reconciler/registry.js";
import { useAccessibleMap } from "../hooks/use-accessible-map.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { isSameNativeValue } from "../reconciler/apply-props.js";
import { isReadOnlyProperty, typeInfoFor } from "../reconciler/metadata.js";
import { ControlledChildrenContext } from "./controlled-context.js";

const Prop = "gtkx:prop";
const ParentOwnedProp = "gtkx:parent-owned-prop";
const NO_PROP_CHILDREN: ReactNode[] = [];

type RoutedPropProps = { propName: string; children: ReactNode };

/** Props for the properties and signals that registering `Self`'s class declared. */
type RegisteredElementProps<Self> = {
    [K in RegisteredPropertyName<Self> & keyof Self]?: Self[K] | undefined;
} & {
    [K in RegisteredSignalName<Self> as `on${Capitalize<Camelized<K>>}`]?: TypedSignalHandler<Self, K> | undefined;
};

/**
 * The props of a component that {@link createElementComponent} creates: `P` and, when `P` types `ref` with a class
 * `registerClass` returned, a prop for each property and signal its registration declared that `P` does not name.
 */
type ElementComponentProps<P> = P extends { ref?: Ref<(infer Self) | null> | undefined }
    ? P & Omit<RegisteredElementProps<Self>, keyof P>
    : P;

const hasElement = (value: unknown): boolean =>
    isValidElement(value) || (Array.isArray(value) && value.some(hasElement));

const isRoutedProp = (key: string, value: unknown): boolean => key !== "children" && key !== "ref" && hasElement(value);

const routedPropType = (typeName: string, key: string): string => {
    const info = typeInfoFor(typeName);

    return isReadOnlyProperty(info, key) && !info.createProps.has(key) ? ParentOwnedProp : Prop;
};

const collectPropChildren = (typeName: string, record: Props): ReactNode[] | null => {
    let propChildren: ReactNode[] | null = null;

    for (const key in record) {
        if (!isRoutedProp(key, record[key])) {
            continue;
        }

        propChildren ??= [];

        propChildren.push(
            createElement(
                routedPropType(typeName, key),
                { propName: key, key: `${Prop}:${key}` },
                record[key] as ReactNode,
            ),
        );
    }

    return propChildren;
};

const isRoutedPropElement = (value: unknown): value is ReactElement<RoutedPropProps> =>
    isValidElement(value) && value.type === Prop;

/**
 * The routed prop children an element built by {@link createElementComponent} hands its host, which
 * come first among the host's children.
 */
const routedPropElements = (props: Props): ReactElement<RoutedPropProps>[] => {
    const children: unknown = props.children;
    const routed: unknown = Array.isArray(children) ? children.at(0) : undefined;

    return Array.isArray(routed) ? routed.filter(isRoutedPropElement) : [];
};

const hostPropsWithout = (record: Props): Props => {
    const hostProps: Props = {};

    for (const key in record) {
        if (key !== "children" && !isRoutedProp(key, record[key])) {
            hostProps[key] = record[key];
        }
    }

    return hostProps;
};

const buildElement = (typeName: string, record: Props): ReactElement => {
    const Host = typeName as ElementType;
    const propChildren = collectPropChildren(typeName, record);

    if (propChildren === null) {
        return (
            <Host {...record}>
                {NO_PROP_CHILDREN}
                {record.children as ReactNode}
            </Host>
        );
    }

    return (
        <Host {...hostPropsWithout(record)}>
            {propChildren}
            {record.children as ReactNode}
        </Host>
    );
};

const subscribeLazyRef = (
    node: LazyNode,
    ref: Ref<GObject.Object> | undefined,
    notify: (() => void) | undefined,
): (() => void) => {
    let object: GObject.Object | null = null;
    let cleanup: (() => void) | undefined;
    const publish = () => {
        if (object === node.adopted) {
            return;
        }

        cleanup?.();
        cleanup = undefined;
        object = node.adopted;

        if (object !== null && ref != null) {
            const assigned = assignRef(ref, object);
            cleanup =
                typeof assigned === "function"
                    ? assigned
                    : () => {
                          assignRef(ref, null);
                      };
        }

        notify?.();
    };

    publish();
    node.adoptionListeners.add(publish);

    return () => {
        node.adoptionListeners.delete(publish);
        cleanup?.();
    };
};

const LazyElement = ({ typeName, record }: { typeName: string; record: Props }): ReactElement => {
    const ref = record.ref as Ref<GObject.Object> | undefined;
    const context = use(ControlledChildrenContext);
    const notify = context?.typeName === typeName ? context.notify : undefined;
    const attach = useCallback(
        (node: LazyNode | null) => (node === null ? undefined : subscribeLazyRef(node, ref, notify)),
        [ref, notify],
    );

    return buildElement(typeName, { ...record, ref: attach });
};

type Build = { values: unknown[]; generation: number };

const isCallback = (value: unknown): boolean =>
    typeof value === "function" && getClassType(value as AnyClass) === TYPE_INVALID;

const isSameElementProp = (name: string, prev: unknown, next: unknown): boolean =>
    name === "children" || name === "ref" || (isCallback(prev) && isCallback(next)) || isSameBuildValue(prev, next);

const isSameElementProps = (prev: Props, next: Props): boolean =>
    [...new Set([...Object.keys(prev), ...Object.keys(next)])].every((name) =>
        isSameElementProp(name, prev[name], next[name]),
    );

/**
 * Whether a construct-only value builds the same object as before: a native value counts by content, as the
 * reconciler compares it, and an element by its type, key and props other than callbacks, refs and children.
 */
const isSameBuildValue = (prev: unknown, next: unknown): boolean => {
    if (isValidElement<Props>(prev) && isValidElement<Props>(next)) {
        return prev.type === next.type && prev.key === next.key && isSameElementProps(prev.props, next.props);
    }

    if (Array.isArray(prev) && Array.isArray(next)) {
        return prev.length === next.length && prev.every((item, index) => isSameBuildValue(item, next[index]));
    }

    return isSameNativeValue(prev, next);
};

const constructOnlyValues = (typeName: string, record: Props): unknown[] =>
    [...typeInfoFor(typeName).constructOnly].map((name) => record[name]);

const RebuiltElement = ({ typeName, record }: { typeName: string; record: Props }): ReactElement => {
    const values = constructOnlyValues(typeName, record);
    const [build, setBuild] = useState<Build>(() => ({ values, generation: 0 }));

    if (!isSameBuildValue(build.values, values)) {
        setBuild({ values, generation: build.generation + 1 });
    }

    return <Fragment key={build.generation}>{buildElement(typeName, record)}</Fragment>;
};

const renderElement = (typeName: string, record: Props): ReactElement => {
    const { isLazy, isRebuilt } = typeInfoFor(typeName);

    if (isLazy) {
        return <LazyElement typeName={typeName} record={record} />;
    }

    return isRebuilt ? <RebuiltElement typeName={typeName} record={record} /> : buildElement(typeName, record);
};

/**
 * Creates a JSX component for a GType, including custom types created with `registerClass`.
 * Generated JSX uses this factory to route element-valued props into named child slots,
 * which bare intrinsic elements cannot do.
 *
 * Supply the props type as the type argument. It cannot be inferred from the GType name;
 * the default `unknown` accepts no attributes. When the props type types `ref` with an instance of a
 * class that `registerClass` returned, as `GtkWidgetProps<Gauge>` does for a registered `Gauge`, the
 * component also takes the properties that registration declared, typed from the class, and an `on…`
 * handler for each signal it declared.
 *
 * @param typeName GType name, such as `GtkButton` or a custom `registerClass` type name.
 * @param cls Wrapper class to retain with its registration during tree shaking. Rendering
 * uses `typeName` for lookup.
 * @returns A component accepting the specified props.
 */
const createElementComponent: <P = unknown>(
    typeName: string,
    cls?: unknown,
) => (props: ElementComponentProps<P>) => ReactNode = (typeName) => {
    const ElementComponent = (props: unknown): ReactNode => {
        const record = props as Props;
        const ref = record.ref as Ref<GObject.Object> | undefined;
        const accessibleRef = useAccessibleMap(record);
        const mergedRef = useMergedRef(ref, accessibleRef);
        const next = accessibleRef === undefined ? record : { ...record, ref: mergedRef };

        return renderElement(typeName, next);
    };

    if (process.env.NODE_ENV !== "production") {
        ElementComponent.displayName = typeName;
    }

    return ElementComponent;
};

export { ParentOwnedProp, Prop, createElementComponent, routedPropElements };
