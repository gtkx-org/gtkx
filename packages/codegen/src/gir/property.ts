import type { GirFunction } from "./function.js";
import type { ParseContext, TypeId } from "./type-id.js";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { PARAMETER_NULLABILITY_OVERRIDES } from "./nullability-overrides.js";
import { type ParameterTransfer, transferOwnership } from "./parameter.js";
import { attr, isAttrTrue, type RawNode } from "./parse.js";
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
};

const isConstructableProperty = (property: GirProperty): boolean =>
    property.writable || property.construct || property.constructOnly;

const isSetterOverriddenNonNullable = (methods: GirFunction[], setterName: string | undefined): boolean => {
    const setter = methods.find((method) => method.name === setterName);
    const [value] = setter?.parameters ?? [];

    return (
        setter?.cIdentifier !== undefined &&
        value !== undefined &&
        PARAMETER_NULLABILITY_OVERRIDES.get(`${setter.cIdentifier}:${value.name}`) === false
    );
};

const isSetterNullable = (methods: GirFunction[], setterName: string | undefined): boolean | undefined =>
    methods.find((method) => method.name === setterName)?.parameters[0]?.nullable;

const isGetterNullable = (methods: GirFunction[], getterName: string | undefined): boolean | undefined =>
    methods.find((method) => method.name === getterName)?.returnValue.nullable;

const propertyFromNode = (node: RawNode, context: ParseContext, methods: GirFunction[]): GirProperty => ({
    ...documentedFromNode(node),
    type: typeRefFromNode(node, context),
    readable: isAttrTrue(node, "readable", true),
    writable: isAttrTrue(node, "writable"),
    construct: isAttrTrue(node, "construct"),
    constructOnly: isAttrTrue(node, "construct-only"),
    introspectable: isAttrTrue(node, "introspectable", true),
    transferOwnership: transferOwnership(node),
    getter: attr(node, "getter"),
    setter: attr(node, "setter"),
    defaultValue: attr(node, "default-value"),
    refusesNull: isSetterOverriddenNonNullable(methods, attr(node, "setter")),
    isSetterNullable: isSetterNullable(methods, attr(node, "setter")),
    isGetterNullable: isGetterNullable(methods, attr(node, "getter")),
});

export { isConstructableProperty, propertyFromNode, type GirProperty };
