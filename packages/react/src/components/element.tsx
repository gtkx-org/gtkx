import type * as GObject from "@gtkx/gi/gobject";
import { type AnyClass, getClassType, TYPE_INVALID } from "@gtkx/runtime";
import { isFastRefreshing, isPlainObject, omit } from "@gtkx/utils";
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
import { findConstructOnlyChange, isSameNativeValue } from "../reconciler/apply-props.js";
import { isReadOnlyProperty, typeInfoFor } from "../reconciler/metadata.js";
import { ControlledChildrenContext } from "./controlled-context.js";
import { nameComponent } from "./named-component.js";

const Prop = "gtkx:prop";
const ParentOwnedProp = "gtkx:parent-owned-prop";

type RoutedPropProps = { propName: string; children: ReactNode };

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

/** The routed prop children that an element built by {@link createElementComponent} hands its host. */
const routedPropElements = (props: Props): ReactElement<RoutedPropProps>[] =>
    Array.isArray(props.children) ? props.children.filter(isRoutedPropElement) : [];

const hostPropsWithout = (record: Props): Props => {
    const hostProps: Props = {};

    for (const key in record) {
        if (key !== "children" && !isRoutedProp(key, record[key])) {
            hostProps[key] = record[key];
        }
    }

    return hostProps;
};

const buildElement = (typeName: string, record: Props, key?: number): ReactElement => {
    const Host = typeName as ElementType;
    const propChildren = collectPropChildren(typeName, record);
    const children = <Fragment key="children">{record.children as ReactNode}</Fragment>;

    return propChildren === null ? (
        <Host key={key} {...record}>
            {children}
        </Host>
    ) : (
        <Host key={key} {...hostPropsWithout(record)}>
            {[...propChildren, children]}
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

type Build = { values: unknown[]; key: number };

const isCallback = (value: unknown): boolean =>
    typeof value === "function" && getClassType(value as AnyClass) === TYPE_INVALID;

const getBuildProps = ({ type, props }: ReactElement<Props>): Props =>
    omit(props, type === Fragment ? ["ref"] : ["children", "ref"]);

const isSameRecord = (prev: Props, next: Props): boolean =>
    [...new Set([...Object.keys(prev), ...Object.keys(next)])].every(
        (name) => (isCallback(prev[name]) && isCallback(next[name])) || isSameBuildValue(prev[name], next[name]),
    );

/**
 * Whether a value builds the same object as before: a native value counts by content, as the reconciler compares it, a
 * plain object by its values other than callbacks, a fragment by its key and children, and any other element by its
 * type, key and props other than callbacks, refs and children.
 */
const isSameBuildValue = (prev: unknown, next: unknown): boolean => {
    if (isValidElement<Props>(prev) && isValidElement<Props>(next)) {
        return (
            prev.type === next.type && prev.key === next.key && isSameRecord(getBuildProps(prev), getBuildProps(next))
        );
    }

    if (Array.isArray(prev) && Array.isArray(next)) {
        return prev.length === next.length && prev.every((item, index) => isSameBuildValue(item, next[index]));
    }

    if (isPlainObject(prev) && isPlainObject(next)) {
        return isSameRecord(prev, next);
    }

    return isSameNativeValue(prev, next);
};

const constructOnlyValues = (typeName: string, record: Props): unknown[] =>
    [...typeInfoFor(typeName).constructOnly].map((name) => record[name]);

/** Returns a key that changes when `values` build another object than before, so that React builds a new element. */
const useBuildKey = (values: unknown[]): number => {
    const [build, setBuild] = useState<Build>(() => ({ values, key: 0 }));

    if (!isSameBuildValue(build.values, values)) {
        setBuild({ values, key: build.key + 1 });
    }

    return build.key;
};

const RebuiltElement = ({ typeName, record }: { typeName: string; record: Props }): ReactElement => {
    const key = useBuildKey(constructOnlyValues(typeName, record));

    return <Fragment key={key}>{buildElement(typeName, record)}</Fragment>;
};

/**
 * Returns a key that changes when a Fast Refresh gives the element a construct-only prop that differs from the one it
 * was built with, so that React builds a new element for the edit. Fast Refresh also runs each `useMemo` of an edited
 * component again, so such a prop can differ without a change to its dependencies. An element given to such a prop
 * is left to the reconciler, and a type that {@link RebuiltElement} builds anew needs no key.
 */
const useRefreshKey = (typeName: string, record: Props): number => {
    const [build, setBuild] = useState({ record, key: 0 });

    if (
        isFastRefreshing() &&
        !typeInfoFor(typeName).isRebuilt &&
        findConstructOnlyChange(typeName, hostPropsWithout(build.record), hostPropsWithout(record)) !== undefined
    ) {
        setBuild({ record, key: build.key + 1 });
    }

    return build.key;
};

const useElementKey: (typeName: string, record: Props) => number | undefined =
    process.env.NODE_ENV === "production" ? () => undefined : useRefreshKey;

const renderElement = (typeName: string, record: Props, key: number | undefined): ReactElement => {
    const { isLazy, isRebuilt } = typeInfoFor(typeName);

    if (isLazy) {
        return <LazyElement key={key} typeName={typeName} record={record} />;
    }

    return isRebuilt ? (
        <RebuiltElement key={key} typeName={typeName} record={record} />
    ) : (
        buildElement(typeName, record, key)
    );
};

/**
 * Creates the component of one GType, which routes element-valued props into named child slots. It adds none of the
 * lifecycle or controlled props that the type's `component` in the element config adds; generated JSX wraps it in
 * that `component`.
 */
const createElementComponent: <P = unknown>(typeName: string, cls?: unknown) => (props: P) => ReactNode = (
    typeName,
) => {
    const ElementComponent = (props: unknown): ReactNode => {
        const record = props as Props;
        const ref = record.ref as Ref<GObject.Object> | undefined;
        const accessibleRef = useAccessibleMap(record);
        const mergedRef = useMergedRef(ref, accessibleRef);
        const next = accessibleRef === undefined ? record : { ...record, ref: mergedRef };
        const key = useElementKey(typeName, next);

        return renderElement(typeName, next, key);
    };

    return nameComponent(ElementComponent, typeName);
};

export { ParentOwnedProp, Prop, createElementComponent, routedPropElements, useBuildKey };
