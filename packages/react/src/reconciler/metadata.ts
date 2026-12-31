import {
    BUILTIN_ELEMENTS,
    COMMITTED_PROPS,
    CONTROLLED_PROPS,
    type ControlledProp,
    defaultPropName,
    EXCLUSIVE_PROPS,
    EXPECTED_ANCESTORS,
    EXPECTED_PARENTS,
    FLAGGED_UNSUPPORTED_PROPS,
    mergeControlledProps,
    REQUIRED_PARENTS,
    SELF_FILLED_PROPS,
    SET_PROPS,
    SETUP_PROPS,
    SHORTHAND_PROPS,
    SIBLING_NAME_PROPS,
    UNRESETTABLE_PROPS,
    UNSUPPORTED_PROPS,
    WIDGET_SHOWING_PROPS,
} from "@gtkx/config/elements";
import {
    type AnyClass,
    getClassType,
    getDeclaredPropertyName,
    TYPE_INVALID,
    typeFromName,
    typeInterfaces,
    typeName,
    typeParent,
} from "@gtkx/runtime";
import {
    elementMetadataVersion,
    type ElementPropertyEntry,
    registeredElementProperties,
    registeredElementSignals,
} from "@gtkx/runtime/internal";
import { controlledProps, future, userEventSignals } from "virtual:gtkx-config";
import type { ContentKind } from "./node.js";
import {
    APP_COMPONENTS,
    type ComponentFactory,
    type ElementBehavior,
    ELEMENTS,
    type ModuleExport,
} from "./registry.js";

type TypeInfo = {
    typeName: string;
    contentKind: ContentKind | null;
    properties: Record<string, ElementPropertyEntry>;
    signals: Record<string, string>;
    userEventSignals: Set<string>;
    controlledProps: Record<string, ControlledProp>;
    defaultProps: Record<string, string>;
    childNamingProps: Set<string>;
    childPositionProps: Map<string, string>;
    anchoredProps: Set<string>;
    rangedProps: Map<string, string[]>;
    behaviors: ElementBehavior[];
    omittedProps: Set<string>;
    unsupportedProps: Set<string>;
    flaggedUnsupportedProps: Set<string>;
    unresettableProps: Set<string>;
    setupProps: Set<string>;
    committedProps: Set<string>;
    selfFilledProps: Set<string>;
    siblingNameProps: Set<string>;
    exclusiveProps: Map<string, string[]>;
    setProps: Map<string, string>;
    shorthandProps: Map<string, string[]>;
    requiredParents: Set<string>;
    expectedParents: Set<string>;
    expectedAncestors: Set<string>;
    showingProps: Set<string>;
    createProps: Set<string>;
    declaredConstructOnly: Set<string>;
    isLazy: boolean;
    isPresented: boolean;
    isAccessible: boolean;
    isRebuilt: boolean;
    hasInitHook: boolean;
    hasCommittedHook: boolean;
    constructOnly: Set<string>;
    construct: Set<string>;
    neverNull: Set<string>;
};

const READABLE = 1;
const WRITABLE = 2;
const CONSTRUCT = 4;
const CONSTRUCT_ONLY = 8;
const NAME = 0;
const FLAGS = 1;
const NEVER_NULL = 2;
const ACCESSIBLE_TYPE = "GtkAccessible";
const WIDGET_TYPE = "GtkWidget";

const CONTENT_KINDS: Record<string, ContentKind> = {
    GtkLabel: "label",
    GtkTextBuffer: "buffer",
    GtkTextTag: "tag",
    GtkTextChildAnchor: "anchor",
};

const declaredControlledProps = mergeControlledProps(CONTROLLED_PROPS, controlledProps);

const controlledPropTable: Record<string, Record<string, ControlledProp>> = future.v3ControlledRestore
    ? declaredControlledProps
    : {};

const ancestryCache: Map<string, string[]> = new Map();
const typeInfoCache: Map<string, TypeInfo> = new Map();
const typeNames: Map<bigint, string | null> = new Map();
const metadataCacheState = { seenVersion: elementMetadataVersion() };

const dropStaleCaches = (): void => {
    const current = elementMetadataVersion();

    if (metadataCacheState.seenVersion === current) {
        return;
    }

    metadataCacheState.seenVersion = current;
    ancestryCache.clear();
    typeInfoCache.clear();
};

const addAncestor = (names: string[], seen: Set<string>, name: string | null): void => {
    if (name === null || seen.has(name)) {
        return;
    }

    seen.add(name);
    names.push(name);
};

const buildAncestry = (name: string): string[] => {
    const names: string[] = [];
    const seen: Set<string> = new Set();
    let type = typeFromName(name);

    while (type !== TYPE_INVALID) {
        addAncestor(names, seen, typeName(type));

        for (const iface of typeInterfaces(type)) {
            addAncestor(names, seen, typeName(iface));
        }

        type = typeParent(type);
    }

    return names;
};

const ancestryFor = (name: string): string[] => ancestryCache.getOrInsertComputed(name, buildAncestry);

const isComponentInherited = (ancestor: string): boolean =>
    APP_COMPONENTS[ancestor]?.isInherited ?? BUILTIN_ELEMENTS[ancestor]?.props?.composition !== "factory";

const findComponent = (name: string): ComponentFactory | ModuleExport | undefined =>
    ancestryFor(name)
        .filter((ancestor) => ancestor === name || isComponentInherited(ancestor))
        .map((ancestor) => APP_COMPONENTS[ancestor]?.component ?? BUILTIN_ELEMENTS[ancestor]?.component)
        .find((component) => component !== undefined);

const addAll = <T>(target: Set<T>, source: Iterable<T> | undefined): void => {
    const items = source ?? [];

    for (const item of items) {
        target.add(item);
    }
};

const accumulateControlledProps = (info: TypeInfo, ancestor: string): void => {
    for (const [prop, controlled] of Object.entries(controlledPropTable[ancestor] ?? {})) {
        info.controlledProps[prop] ??= controlled;
    }

    for (const [prop, { namesChild, positionIn, isAnchored, range }] of Object.entries(
        declaredControlledProps[ancestor] ?? {},
    )) {
        info.defaultProps[defaultPropName(prop)] ??= prop;

        if (namesChild === true) {
            info.childNamingProps.add(prop);
        }

        if (positionIn !== undefined && !info.childPositionProps.has(prop)) {
            info.childPositionProps.set(prop, positionIn);
        }

        if (isAnchored === true) {
            info.anchoredProps.add(prop);
        }

        if (range !== undefined && !info.rangedProps.has(prop)) {
            info.rangedProps.set(
                prop,
                range.filter((bound) => bound !== undefined),
            );
        }
    }
};

const accumulateAncestor = (info: TypeInfo, ancestor: string): void => {
    const config = ELEMENTS[ancestor];
    Object.assign(info.signals, registeredElementSignals[ancestor] ?? {});
    addAll(info.userEventSignals, userEventSignals[ancestor]);
    addAll(info.unsupportedProps, UNSUPPORTED_PROPS[ancestor]);

    addAll(
        future.v3ExactPropTypes ? info.unsupportedProps : info.flaggedUnsupportedProps,
        FLAGGED_UNSUPPORTED_PROPS[ancestor],
    );

    addAll(info.unresettableProps, UNRESETTABLE_PROPS[ancestor]);
    addAll(info.setupProps, SETUP_PROPS[ancestor]);
    addAll(info.committedProps, COMMITTED_PROPS[ancestor]);
    addAll(info.selfFilledProps, SELF_FILLED_PROPS[ancestor]);
    addAll(info.siblingNameProps, SIBLING_NAME_PROPS[ancestor]);
    addAll(info.requiredParents, REQUIRED_PARENTS[ancestor]);

    for (const group of EXCLUSIVE_PROPS[ancestor] ?? []) {
        for (const name of group) {
            info.exclusiveProps.set(name, group);
        }
    }

    for (const [name, setProp] of Object.entries(SET_PROPS[ancestor] ?? {})) {
        info.setProps.set(name, setProp);
    }

    for (const [name, parts] of Object.entries(SHORTHAND_PROPS[ancestor] ?? {})) {
        info.shorthandProps.set(name, parts);
    }

    addAll(info.expectedParents, EXPECTED_PARENTS[ancestor]);
    addAll(info.expectedAncestors, EXPECTED_ANCESTORS[ancestor]);
    addAll(info.showingProps, WIDGET_SHOWING_PROPS[ancestor]);
    accumulateControlledProps(info, ancestor);

    if (config?.props?.composition === "factory" && ancestor !== info.typeName) {
        return;
    }

    info.behaviors.push(...(config?.behaviors ?? []));
    addAll(info.omittedProps, config?.omittedProps);
    addAll(info.declaredConstructOnly, config?.props?.constructOnly);
};

const resolveProperty = (info: TypeInfo, name: string, entry: ElementPropertyEntry): void => {
    if ((entry[FLAGS] & CONSTRUCT_ONLY) !== 0) {
        info.constructOnly.add(name);
    }

    if ((entry[FLAGS] & (WRITABLE | CONSTRUCT | CONSTRUCT_ONLY)) !== 0) {
        info.construct.add(name);
    }

    if (entry[NEVER_NULL] === true) {
        info.neverNull.add(name);
    }
};

const resolveProperties = (info: TypeInfo): void => {
    for (const [name, entry] of Object.entries(info.properties)) {
        resolveProperty(info, name, entry);
    }
};

const resolveSetProps = (info: TypeInfo): void => {
    for (const name of Object.keys(info.properties)) {
        if (info.construct.has(`${name}Set`)) {
            info.setProps.set(name, `${name}Set`);
        }
    }
};

const isWritableAfterConstruction = (entry: ElementPropertyEntry): boolean =>
    (entry[FLAGS] & (WRITABLE | CONSTRUCT_ONLY)) === WRITABLE;

const isRebuiltType = (info: TypeInfo): boolean =>
    info.constructOnly.size > 0 && !Object.values(info.properties).some(isWritableAfterConstruction);

const applyBehaviorFlags = (info: TypeInfo, behavior: ElementBehavior): void => {
    addAll(info.declaredConstructOnly, behavior.constructOnly);
};

const resolveBehaviorFlags = (info: TypeInfo): void => {
    for (const behavior of info.behaviors) {
        applyBehaviorFlags(info, behavior);
    }
};

const resolveCreateProps = (info: TypeInfo): void => {
    const { behaviors = [], props } = ELEMENTS[info.typeName] ?? {};
    const [creator, ...replaced] = behaviors.filter((behavior) => behavior.create !== undefined);

    if (creator === undefined) {
        return;
    }

    addAll(info.createProps, props?.constructOnly);
    addAll(info.createProps, creator.constructOnly);

    for (const name of replaced.flatMap((behavior) => behavior.constructOnly ?? [])) {
        if (hasProperty(info, name) && creator.constructOnly?.includes(name) !== true) {
            info.createProps.delete(name);
            info.declaredConstructOnly.delete(name);
        } else {
            info.createProps.add(name);
        }
    }
};

const omitContainerConstructedProps = (info: TypeInfo): void => {
    for (const name of info.constructOnly) {
        if (info.isLazy && !info.declaredConstructOnly.has(name)) {
            info.omittedProps.add(name);
        }
    }
};

const createTypeInfo = (name: string, chain: readonly string[]): TypeInfo => ({
    typeName: name,
    contentKind: chain.map((ancestor) => CONTENT_KINDS[ancestor]).find((kind) => kind !== undefined) ?? null,
    properties: {},
    signals: {},
    userEventSignals: new Set(),
    controlledProps: {},
    defaultProps: {},
    childNamingProps: new Set(),
    childPositionProps: new Map(),
    anchoredProps: new Set(),
    rangedProps: new Map(),
    behaviors: [],
    omittedProps: new Set(),
    unsupportedProps: new Set(),
    flaggedUnsupportedProps: new Set(),
    unresettableProps: new Set(),
    setupProps: new Set(),
    committedProps: new Set(),
    selfFilledProps: new Set(),
    siblingNameProps: new Set(),
    exclusiveProps: new Map(),
    setProps: new Map(),
    shorthandProps: new Map(),
    requiredParents: new Set(),
    expectedParents: new Set(),
    expectedAncestors: new Set(),
    showingProps: new Set(),
    createProps: new Set(),
    declaredConstructOnly: new Set(),
    isLazy: false,
    isPresented: chain.some((ancestor) => REQUIRED_PARENTS[ancestor]?.length === 0),
    isAccessible: chain.includes(ACCESSIBLE_TYPE),
    isRebuilt: false,
    hasInitHook: false,
    hasCommittedHook: false,
    constructOnly: new Set(),
    construct: new Set(),
    neverNull: new Set(),
});

const buildTypeInfo = (name: string): TypeInfo => {
    const chain = ancestryFor(name);
    const info = createTypeInfo(name, chain);

    for (const ancestor of chain) {
        accumulateAncestor(info, ancestor);
    }

    resolveBehaviorFlags(info);
    info.hasInitHook = info.behaviors.some((behavior) => behavior.init !== undefined);
    info.hasCommittedHook = info.behaviors.some((behavior) => behavior.committed !== undefined);
    info.isLazy = chain.some((ancestor) => ELEMENTS[ancestor]?.isLazy === true);

    for (const ancestor of chain.toReversed()) {
        Object.assign(info.properties, registeredElementProperties[ancestor] ?? {});
    }

    for (const name of info.unsupportedProps) {
        delete info.properties[name];
    }

    resolveProperties(info);
    resolveCreateProps(info);
    resolveSetProps(info);
    omitContainerConstructedProps(info);
    info.isRebuilt = isRebuiltType(info);

    return info;
};

const typeInfoFor = (name: string): TypeInfo => {
    dropStaleCaches();

    return typeInfoCache.getOrInsertComputed(name, buildTypeInfo);
};

const getTypeInfo = (object: object): TypeInfo | undefined => {
    const name = typeNames.getOrInsertComputed(getClassType(object.constructor as AnyClass), typeName);

    return name === null ? undefined : typeInfoFor(name);
};

const hasProperty = (info: TypeInfo, accessor: string): boolean => Object.hasOwn(info.properties, accessor);

const isWidgetProperty = (info: TypeInfo, accessor: string): boolean =>
    hasProperty(info, accessor) && info.properties[accessor] === registeredElementProperties[WIDGET_TYPE]?.[accessor];

const hasSetter = (prototype: object | null, name: string): boolean => {
    let current = prototype;

    while (current !== null) {
        const descriptor = Object.getOwnPropertyDescriptor(current, name);

        if (descriptor !== undefined) {
            return descriptor.set !== undefined;
        }

        current = Reflect.getPrototypeOf(current);
    }

    return false;
};

const isKnownProp = (info: TypeInfo, prototype: object | null, name: string): boolean =>
    hasProperty(info, name) || hasSetter(prototype, name);

const isReadableProperty = (info: TypeInfo, accessor: string): boolean =>
    ((info.properties[accessor]?.[FLAGS] ?? 0) & READABLE) !== 0;

const isReadOnlyProperty = (info: TypeInfo, accessor: string): boolean =>
    ((info.properties[accessor]?.[FLAGS] ?? 0) & (READABLE | WRITABLE)) === READABLE;

const propertyNameFor = (info: TypeInfo, accessor: string): string | undefined => info.properties[accessor]?.[NAME];

const getPropertyName = (object: object, accessor: string): string | undefined => {
    const info = getTypeInfo(object);

    return (
        (info === undefined ? undefined : propertyNameFor(info, accessor)) ?? getDeclaredPropertyName(object, accessor)
    );
};

export {
    getPropertyName,
    hasProperty,
    hasSetter,
    isKnownProp,
    isReadableProperty,
    isReadOnlyProperty,
    isWidgetProperty,
    propertyNameFor,
    findComponent,
    typeInfoFor,
    type TypeInfo,
};
