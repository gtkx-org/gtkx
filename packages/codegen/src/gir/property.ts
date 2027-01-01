import type { GirFunction } from "./function.js";
import type { ParseContext, TypeId } from "./type-id.js";
import type { GirType } from "./type.js";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { NULLABILITY_OVERRIDES } from "./nullability-overrides.js";
import { type ParameterTransfer, transferOwnership } from "./parameter.js";
import { attr, getChild, getChildren, isAttrTrue, type RawNode } from "./parse.js";
import { typeRefFromNode } from "./type-ref.js";

type GirProperty = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    type: TypeId | undefined;
    readable: boolean;
    writable: boolean;
    construct: boolean;
    constructOnly: boolean;
    introspectable: boolean;
    transferOwnership: ParameterTransfer;
    getter: string | undefined;
    setter: string | undefined;
    defaultValue: string | undefined;
    refusesNull: boolean;
    isSetterNullable: boolean | undefined;
    isGetterNullable: boolean | undefined;
    neverReadsNull: boolean;
    isTypedByGetter: boolean;
};

const GETTER_ATTRIBUTE = "org.gtk.Property.get";

const isConstructableProperty = (property: GirProperty): boolean =>
    property.writable || property.construct || property.constructOnly;

const isSetterOverriddenNonNullable = (methods: GirFunction[], setterName: string | undefined): boolean => {
    const setter = methods.find((method) => method.name === setterName);
    const [value] = setter?.parameters ?? [];

    return (
        setter?.cIdentifier !== undefined &&
        value !== undefined &&
        NULLABILITY_OVERRIDES.get(`${setter.cIdentifier}:${value.name}`) === false
    );
};

const isSetterNullable = (methods: GirFunction[], setterName: string | undefined): boolean | undefined =>
    methods.find((method) => method.name === setterName)?.parameters[0]?.nullable;

const findGetter = (methods: GirFunction[], node: RawNode): GirFunction | undefined => {
    const name = attr(node, "name");
    const getterName = attr(node, "getter");

    return methods.find(
        (method) => method.name === getterName || (method.getProperty !== undefined && method.getProperty === name),
    );
};

const isPointer = (ref: TypeId, context: ParseContext): boolean => {
    const type = context.typeFor(ref);

    return type?.kind === "primitive" && type.category === "pointer";
};

const findUntypedContainer = (ref: TypeId | undefined, context: ParseContext): GirType | undefined => {
    const type = ref === undefined ? undefined : context.typeFor(ref);

    const isUntyped =
        (type?.kind === "list" && isPointer(type.element, context)) ||
        (type?.kind === "hashtable" && isPointer(type.key, context) && isPointer(type.value, context));

    return isUntyped ? type : undefined;
};

const isSameContainer = (type: GirType, ref: TypeId | undefined, context: ParseContext): boolean => {
    const other = ref === undefined ? undefined : context.typeFor(ref);

    return type.kind === "list" ? other?.kind === "list" && other.flavor === type.flavor : other?.kind === type.kind;
};

const findNamedGetter = (methods: GirFunction[], node: RawNode): GirFunction | undefined => {
    const attribute = getChildren(node, "attribute").find((candidate) => attr(candidate, "name") === GETTER_ATTRIBUTE);
    const cIdentifier = attr(attribute, "value");

    const getter =
        cIdentifier === undefined
            ? findGetter(methods, node)
            : methods.find((method) => method.cIdentifier === cIdentifier);

    return getter?.introspectable === true && getter.parameters.length === 0 ? getter : undefined;
};

const findTypingGetter = (
    methods: GirFunction[],
    node: RawNode,
    ref: TypeId | undefined,
    context: ParseContext,
): GirFunction | undefined => {
    const typeNode = getChild(node, "type");

    if (typeNode !== undefined && attr(typeNode, "name") === undefined) {
        return findNamedGetter(methods, node);
    }

    const container = findUntypedContainer(ref, context);

    if (container === undefined) {
        return undefined;
    }

    const getter = findNamedGetter(methods, node);

    return isSameContainer(container, getter?.returnValue.type, context) ? getter : undefined;
};

const propertyFromNode = (node: RawNode, owner: string, context: ParseContext, methods: GirFunction[]): GirProperty => {
    const type = typeRefFromNode(node, context);
    const typingGetter = findTypingGetter(methods, node, type, context);
    const getter = typingGetter ?? findGetter(methods, node);
    const canReadNull = NULLABILITY_OVERRIDES.get(`${owner}:${attr(node, "name") ?? ""}`);

    return {
        ...documentedFromNode(node),
        type: typingGetter?.returnValue.type ?? type,
        readable: isAttrTrue(node, "readable", true),
        writable: isAttrTrue(node, "writable"),
        construct: isAttrTrue(node, "construct"),
        constructOnly: isAttrTrue(node, "construct-only"),
        introspectable: typingGetter !== undefined || isAttrTrue(node, "introspectable", true),
        transferOwnership: transferOwnership(node),
        getter: typingGetter?.name ?? attr(node, "getter"),
        setter: attr(node, "setter"),
        defaultValue: attr(node, "default-value"),
        refusesNull: isSetterOverriddenNonNullable(methods, attr(node, "setter")),
        isSetterNullable: isSetterNullable(methods, attr(node, "setter")),
        isGetterNullable: getter?.returnValue.nullable,
        neverReadsNull: canReadNull === undefined ? getter?.returnValue.isNeverNull === true : !canReadNull,
        isTypedByGetter: typingGetter !== undefined,
    };
};

export { isConstructableProperty, propertyFromNode, type GirProperty };
