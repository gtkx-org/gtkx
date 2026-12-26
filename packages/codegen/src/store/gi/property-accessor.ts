import { sourceStringLiteral, toCamelIdentifier } from "@gtkx/utils";
import type { GirFunction } from "../../gir/function.js";
import type { TypeId } from "../../gir/type-id.js";
import type { GirType } from "../../gir/type.js";
import type { LibraryContext, ModuleContext } from "../../writer/context.js";
import { isEmptyWhenNull, renderDescriptor } from "../../analysis/descriptor-render.js";
import { hasPropertyAccessor, isWritableProperty } from "../../analysis/property-admission.js";
import { renderParameterTsType, renderTsType } from "../../analysis/ts-type.js";
import { typeKey } from "../../analysis/type-key.js";
import {
    isUnboundedArray,
    primitiveCategoryFor,
    primitiveCategoryThroughAliases,
    underlyingType,
} from "../../analysis/type-shape.js";
import { type GirProperty, isConstructableProperty } from "../../gir/property.js";
import { renderBlock } from "../../writer/emit.js";
import { getDoc } from "./doc-spec.js";
import { methodExportName } from "./method.js";

type InheritedAccessorTypes = {
    readType: string | undefined;
    writeType: string | undefined;
};

type ResolvedAccessor = {
    property: GirProperty;
    jsName: string;
    readType: string;
    writeType: string;
    hasGetter: boolean;
    isWritable: boolean;
    hasInheritedTypes: boolean;
    supportsDescriptorFreeAccess: boolean;
    /** Whether its class registers the descriptor that reads it by name, a readable container property. */
    registersReadDescriptor: boolean;
};

type PropertyAccessorArgs = {
    context: ModuleContext;
    property: GirProperty;
    claimedNames: Set<string>;
    inheritedTypes?: InheritedAccessorTypes | undefined;
    inheritedNames?: Set<string> | undefined;
};

/**
 * The generated class an accessor belongs to: the local name its prototype is reached through, its
 * GIR methods by name, the member names its body has already emitted, and those among them that
 * shadow an ancestor's member of another signature.
 */
type AccessorOwner = {
    name: string;
    methodByName: Map<string, GirFunction>;
    claimedNames: Set<string>;
    shadowedNames: Set<string>;
};

const getUnderlyingType = (context: LibraryContext, property: GirProperty): GirType | undefined =>
    property.type === undefined ? undefined : underlyingType(context.library, property.type);

const NON_NULLABLE_KINDS: Set<string> = new Set(["primitive", "enum"]);

const isNullablePropertyType = (context: LibraryContext, type: TypeId | undefined): boolean => {
    if (type === undefined) {
        return false;
    }

    const resolved = context.library.typeFor(type);

    if (resolved === undefined) {
        return true;
    }

    if (resolved.kind === "alias") {
        return isNullablePropertyType(context, resolved.value.target);
    }

    return !NON_NULLABLE_KINDS.has(resolved.kind);
};

const isNullableProperty = (context: LibraryContext, property: GirProperty): boolean =>
    property.defaultValue === "NULL" || isNullablePropertyType(context, property.type);

/**
 * The property whose getter `method` is, as GIR declares it with `glib:get-property` on the method or `getter` on the
 * property, when the method returns a string or another value that C can leave NULL, and does not throw.
 */
const findGetterProperty = (context: LibraryContext, method: GirFunction): GirProperty | undefined => {
    const { type } = method.returnValue;
    const owner = method.instance?.type === undefined ? undefined : context.library.typeFor(method.instance.type);
    const canReturnNull =
        isNullablePropertyType(context, type) || primitiveCategoryThroughAliases(context.library, type) === "string";

    if (method.throws || !canReturnNull || (owner?.kind !== "class" && owner?.kind !== "interface")) {
        return undefined;
    }

    return owner.value.properties.find(
        (property) => property.getter === method.name || property.name === method.getProperty,
    );
};

/**
 * Whether `property` takes `null` when written: no override records that its setter refuses `NULL`, and its type holds
 * `null`, or it holds a string that it has no setter for or whose setter GIR marks nullable.
 */
const isNullablePropertyWrite = (context: LibraryContext, property: GirProperty): boolean =>
    !property.refusesNull &&
    (isNullableProperty(context, property) ||
        (property.isSetterNullable !== false &&
            primitiveCategoryThroughAliases(context.library, property.type) === "string"));

/**
 * Whether reading `property` can give `null`: GIR marks its getter's return nullable, or its type holds `null` and, under
 * `future.v3NullableGetters`, no override records that its getter never returns NULL. A property that takes its getter's
 * type reads what the getter returns.
 */
const isNullablePropertyRead = (context: LibraryContext, property: GirProperty): boolean => {
    if (property.isTypedByGetter) {
        return property.isGetterNullable === true && !isEmptyWhenNull(getUnderlyingType(context, property));
    }

    return (
        property.isGetterNullable === true ||
        (isNullableProperty(context, property) &&
            !(context.library.future.v3NullableGetters && property.neverReadsNull))
    );
};

const declaredReadType = (context: ModuleContext, property: GirProperty): string =>
    renderTsType(context, property.type, isNullablePropertyRead(context, property));

const declaredWriteType = (context: ModuleContext, property: GirProperty): string =>
    renderParameterTsType(context, property.type, {
        isNullable: isNullablePropertyWrite(context, property),
        isValueWidened: false,
        isClosureWidened: true,
        canAcceptTypedArrayViews: property.transferOwnership === "none",
    });

const canAccessPropertyWithoutDescriptor = (context: ModuleContext, ref: TypeId | undefined): boolean => {
    if (ref === undefined) {
        return false;
    }

    const type = underlyingType(context.library, ref);

    if (type === undefined) {
        return false;
    }

    switch (type.kind) {
        case "primitive": {
            return type.category !== "pointer" && type.category !== "unichar" && type.category !== "void";
        }
        case "enum": {
            return true;
        }
        case "class":
        case "interface":
        case "record": {
            return type.value.glibGetType !== undefined;
        }
        case "carray": {
            return isUnboundedArray(type) && primitiveCategoryFor(context.library, type.element) === "string";
        }
        case "list": {
            return type.flavor === "gbytearray";
        }
        case "alias":
        case "callback":
        case "hashtable":
        case "varargs": {
            return false;
        }
    }
};

const CONTAINER_KINDS: ReadonlySet<string> = new Set(["carray", "list", "hashtable"]);

const isContainerType = (context: LibraryContext, ref: TypeId | undefined): boolean => {
    const type = ref === undefined ? undefined : underlyingType(context.library, ref);

    return type !== undefined && CONTAINER_KINDS.has(type.kind);
};

/** Whether `GObject.getProperty` and `useProperty` read the property by name alone. */
const isDescriptorFreeRead = (accessor: ResolvedAccessor): boolean =>
    accessor.hasGetter && (accessor.supportsDescriptorFreeAccess || accessor.registersReadDescriptor);

const isSkippedAccessor = (args: PropertyAccessorArgs, jsName: string): boolean =>
    !args.property.introspectable ||
    args.claimedNames.has(jsName) ||
    args.inheritedNames?.has(jsName) === true ||
    jsName === "constructor";

const isAccessorEmittable = (args: PropertyAccessorArgs, jsName: string, isWritable: boolean): boolean =>
    !isSkippedAccessor(args, jsName) && (args.property.readable || isWritable);

const resolvePropertyMetadata = (
    context: ModuleContext,
    property: GirProperty,
    inheritedTypes?: InheritedAccessorTypes,
): ResolvedAccessor | undefined => {
    const jsName = toCamelIdentifier(property.name);

    if (!hasPropertyAccessor(context.library, property)) {
        return undefined;
    }

    const isWritable = isWritableProperty(property);
    const hasGetter = property.readable;
    const isDescriptorFreeType = canAccessPropertyWithoutDescriptor(context, property.type);
    const supportsDescriptorFreeAccess = isConstructableProperty(property) || isDescriptorFreeType;

    return {
        property,
        jsName,
        readType: inheritedTypes?.readType ?? declaredReadType(context, property),
        writeType: inheritedTypes?.writeType ?? declaredWriteType(context, property),
        hasGetter,
        isWritable,
        hasInheritedTypes: inheritedTypes !== undefined,
        supportsDescriptorFreeAccess,
        registersReadDescriptor: hasGetter && !isDescriptorFreeType && isContainerType(context, property.type),
    };
};

const resolveAccessor = (args: PropertyAccessorArgs): ResolvedAccessor | undefined => {
    const accessor = resolvePropertyMetadata(args.context, args.property, args.inheritedTypes);

    if (accessor === undefined || !isAccessorEmittable(args, accessor.jsName, accessor.isWritable)) {
        return undefined;
    }

    return accessor;
};

const resolveAccessorTypes = (context: ModuleContext, property: GirProperty): InheritedAccessorTypes | undefined => {
    const accessor = resolvePropertyMetadata(context, property);

    if (accessor === undefined) {
        return undefined;
    }

    return {
        readType: accessor.hasGetter ? accessor.readType : undefined,
        writeType: accessor.isWritable ? accessor.writeType : undefined,
    };
};

const withAccessor = (
    args: PropertyAccessorArgs,
    render: (accessor: ResolvedAccessor) => string,
): string | undefined => {
    const accessor = resolveAccessor(args);

    if (accessor === undefined) {
        return undefined;
    }

    return render(accessor);
};

const renderResolvedPropertyAccessor = (
    context: ModuleContext,
    property: GirProperty,
    accessor: ResolvedAccessor,
    owner?: AccessorOwner,
): string => {
    const { jsName, readType, writeType, hasGetter, isWritable } = accessor;
    const blocks: string[] = [];

    if (hasGetter) {
        const body = delegatedGetBody(context, accessor, owner) ?? renderGenericGetBody(context, property, readType);
        blocks.push(renderBlock(`get ${jsName}(): ${readType}`, body));
    }

    if (isWritable) {
        const body = delegatedSetBody(context, accessor, owner) ?? renderGenericSetBody(context, property);
        blocks.push(renderBlock(`set ${jsName}(value: ${writeType})`, body));
    }

    return `${getDoc(context.docLinks, property)}${blocks.join("\n\n")}`;
};

const renderPropertyAccessor = (args: PropertyAccessorArgs): string | undefined =>
    withAccessor(args, (accessor) => renderResolvedPropertyAccessor(args.context, args.property, accessor));

const renderAccessorPairSignature = (accessor: ResolvedAccessor): string => {
    const { jsName, readType, writeType, hasGetter, isWritable } = accessor;

    if (!hasGetter) {
        return `set ${jsName}(value: ${writeType});`;
    }

    if (!isWritable) {
        return `get ${jsName}(): ${readType};`;
    }

    if (readType === writeType) {
        return `${jsName}: ${readType};`;
    }

    return `get ${jsName}(): ${readType};\nset ${jsName}(value: ${writeType});`;
};

const renderPropertyAccessorSignature = (args: PropertyAccessorArgs): string | undefined =>
    withAccessor(
        args,
        (accessor) => `${getDoc(args.context.docLinks, args.property)}${renderAccessorPairSignature(accessor)}`,
    );

const renderPropertyDescriptor = (context: ModuleContext, property: GirProperty): string => {
    const descriptor = renderDescriptor(context, property.type, property.transferOwnership, { isReceived: true });
    const type = getUnderlyingType(context, property);
    const isArray = type?.kind === "carray" || type?.kind === "list";

    if (!isArray || (property.isTypedByGetter && !isNullablePropertyRead(context, property))) {
        return descriptor;
    }

    context.addRuntimeInternalImport("preserveArrayNull");

    return `preserveArrayNull(${descriptor})`;
};

const renderGenericGetBody = (context: ModuleContext, property: GirProperty, tsType: string): string => {
    context.addRuntimeInternalImport("getProperty");
    context.addRuntimeInternalImport("t");
    const descriptor = renderPropertyDescriptor(context, property);

    return `return getProperty(this, ${sourceStringLiteral(property.name)}, ${descriptor}) as ${tsType};`;
};

const renderGenericSetBody = (context: ModuleContext, property: GirProperty): string => {
    context.addRuntimeInternalImport("setProperty");
    context.addRuntimeInternalImport("t");
    const descriptor = renderPropertyDescriptor(context, property);

    return `setProperty(this, ${sourceStringLiteral(property.name)}, ${descriptor}, value);`;
};

const isOwnMember = (owner: AccessorOwner, method: GirFunction): boolean => {
    const member = methodExportName(method);

    return owner.claimedNames.has(member) && !owner.shadowedNames.has(member);
};

const ownMethod = (owner: AccessorOwner, name: string | undefined): GirFunction | undefined => {
    const method = name === undefined ? undefined : owner.methodByName.get(name);

    return method === undefined || method.throws || !isOwnMember(owner, method) ? undefined : method;
};

const isPropertyTyped = (context: ModuleContext, property: GirProperty, ref: TypeId | undefined): boolean =>
    property.type !== undefined && typeKey(context.library, ref) === typeKey(context.library, property.type);

const holdsAllValues = (context: ModuleContext, property: GirProperty, isNullable: boolean): boolean =>
    isNullable || !isNullableProperty(context, property);

const delegatedGetter = (
    context: ModuleContext,
    property: GirProperty,
    owner: AccessorOwner,
): GirFunction | undefined => {
    const getter = ownMethod(owner, property.getter);

    if (getter === undefined || getter.parameters.length > 0) {
        return undefined;
    }

    const { returnValue } = getter;

    return isPropertyTyped(context, property, returnValue.type) &&
        holdsAllValues(context, property, returnValue.nullable)
        ? getter
        : undefined;
};

const delegatedSetter = (
    context: ModuleContext,
    property: GirProperty,
    owner: AccessorOwner,
): GirFunction | undefined => {
    const setter = ownMethod(owner, property.setter);
    const [parameter, ...rest] = setter?.parameters ?? [];

    if (setter === undefined || parameter === undefined || rest.length > 0 || parameter.direction !== "in") {
        return undefined;
    }

    return typeKey(context.library, setter.returnValue.type) === "void" &&
        isPropertyTyped(context, property, parameter.type) &&
        (parameter.nullable || !isNullablePropertyWrite(context, property))
        ? setter
        : undefined;
};

const ownMethodCall = (owner: AccessorOwner, method: GirFunction, args: string): string =>
    `${owner.name}.prototype.${methodExportName(method)}.call(${args})`;

const delegatedGetBody = (
    context: ModuleContext,
    accessor: ResolvedAccessor,
    owner: AccessorOwner | undefined,
): string | undefined => {
    if (owner === undefined || accessor.hasInheritedTypes) {
        return undefined;
    }

    const getter = delegatedGetter(context, accessor.property, owner);

    return getter === undefined ? undefined : `return ${ownMethodCall(owner, getter, "this")} as ${accessor.readType};`;
};

const delegatedSetBody = (
    context: ModuleContext,
    accessor: ResolvedAccessor,
    owner: AccessorOwner | undefined,
): string | undefined => {
    if (owner === undefined || accessor.hasInheritedTypes) {
        return undefined;
    }

    const setter = delegatedSetter(context, accessor.property, owner);

    return setter === undefined ? undefined : `${ownMethodCall(owner, setter, "this, value")};`;
};

export {
    findGetterProperty,
    isDescriptorFreeRead,
    isNullableProperty,
    isNullablePropertyRead,
    isNullablePropertyWrite,
    renderPropertyDescriptor,
    resolveAccessor,
    resolvePropertyMetadata,
    resolveAccessorTypes,
    renderResolvedPropertyAccessor,
    renderPropertyAccessor,
    renderPropertyAccessorSignature,
    type InheritedAccessorTypes,
    type ResolvedAccessor,
    type PropertyAccessorArgs,
};
