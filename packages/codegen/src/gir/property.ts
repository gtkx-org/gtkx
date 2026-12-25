import type { GirFunction } from "./function.js";
import type { ParseContext, TypeId } from "./type-id.js";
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
    /** Whether a nullability override records that the property's setter refuses NULL, which a NULL write reaches. */
    refusesNull: boolean;
    /** Whether the property's setter takes NULL, as GIR or a nullability override records; `undefined` without one. */
    isSetterNullable: boolean | undefined;
    /** Whether the property's getter can return NULL, as GIR or a nullability override records; `undefined` without one. */
    isGetterNullable: boolean | undefined;
    /** Whether a nullability override records that the property's getter never returns NULL. */
    neverReadsNull: boolean;
    /** Whether GIR gives the property no type, so it has the type that its getter returns. */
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

/** The property's getter: the method it names as its getter, or the one that names it with `glib:get-property`. */
const findGetter = (methods: GirFunction[], node: RawNode): GirFunction | undefined => {
    const name = attr(node, "name");
    const getterName = attr(node, "getter");

    return methods.find(
        (method) => method.name === getterName || (method.getProperty !== undefined && method.getProperty === name),
    );
};

/**
 * The getter whose type an untyped property takes. The scanner leaves out the `getter` of a property whose type it does
 * not know and keeps the attribute that names the getter's C function.
 */
const findTypingGetter = (methods: GirFunction[], node: RawNode): GirFunction | undefined => {
    const typeNode = getChild(node, "type");

    if (typeNode === undefined || attr(typeNode, "name") !== undefined) {
        return undefined;
    }

    const attribute = getChildren(node, "attribute").find((candidate) => attr(candidate, "name") === GETTER_ATTRIBUTE);
    const cIdentifier = attr(attribute, "value");
    const getter =
        cIdentifier === undefined
            ? findGetter(methods, node)
            : methods.find((method) => method.cIdentifier === cIdentifier);

    return getter?.introspectable === true && getter.parameters.length === 0 ? getter : undefined;
};

const isGetterOverriddenNonNullable = (getter: GirFunction | undefined): boolean =>
    getter?.cIdentifier !== undefined && NULLABILITY_OVERRIDES.get(`${getter.cIdentifier}:return`) === false;

const propertyFromNode = (node: RawNode, context: ParseContext, methods: GirFunction[]): GirProperty => {
    const typingGetter = findTypingGetter(methods, node);
    const getter = typingGetter ?? findGetter(methods, node);

    return {
        ...documentedFromNode(node),
        type: typingGetter?.returnValue.type ?? typeRefFromNode(node, context),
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
        neverReadsNull: isGetterOverriddenNonNullable(getter),
        isTypedByGetter: typingGetter !== undefined,
    };
};

export { isConstructableProperty, propertyFromNode, type GirProperty };
