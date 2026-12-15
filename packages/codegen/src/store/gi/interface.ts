import { sanitizeTypeIdentifier, sourceStringLiteral } from "@gtkx/utils";
import type { GirClass } from "../../gir/class.js";
import type { GirProperty } from "../../gir/property.js";
import type { ModuleContext } from "../../writer/context.js";
import type { Declaration } from "../../writer/module.js";
import { resolvePrerequisiteReference } from "../../analysis/inheritance.js";
import { omittedTypeRef, prerequisiteConflicts } from "../../analysis/interface-conflicts.js";
import { isEmittableProperty } from "../../analysis/property-admission.js";
import { resolveClassOrInterface, resolveInterfaces } from "../../gir/ancestry.js";
import { isEmittableEntity } from "../../gir/emittable.js";
import { declaredTypeNames, type GirNamespace, namespaceDirectory } from "../../gir/namespace.js";
import { renderJsDoc } from "../../writer/doc.js";
import { privateName, renderBlock, renderBraced, renderBracedOrEmpty } from "../../writer/emit.js";
import {
    type Callables,
    dedupeCallables,
    generateBindings,
    type InstanceMemberRenderer,
    type InstanceScope,
    instanceScope,
    isEmittableCallable,
    renderClassInstanceMember,
    renderInstanceMethodSignature,
    renderShadowingClassInstanceMember,
    renderStaticHead,
    resolveInstanceMember,
} from "./callables.js";
import { annotationSpec, getDoc } from "./doc-spec.js";
import { renderRejectingConstructorDoc } from "./constructor-props.js";
import { appendElementMetadata } from "./element-metadata.js";
import { declareFoldedClass } from "./folded.js";
import { gtypeMemberDeclaration, renderSourceGtype } from "./gtype-binding.js";
import { methodExportName } from "./method.js";
import { nativeIdentityMember } from "./native-instance.js";
import { interfaceExtension } from "./overrides.js";
import { renderInterfacePropertyDeclarations } from "./properties.js";
import {
    type PropertyAccessorArgs,
    renderPropertyAccessor,
    renderPropertyAccessorSignature,
} from "./property-accessor.js";
import { appendInterfaceRegistration } from "./registration.js";
import { renderSignalDeclarations, renderSignalMembers, renderSignalRegistration } from "./signal.js";
import { hasCallableVfuncSlots, renderVfuncMembers, renderVfuncMetadata, type VfuncMemberMode } from "./vtable.js";

type InterfaceMemberRenderers = {
    renderMethod: InstanceMemberRenderer;
    renderProperty: (args: PropertyAccessorArgs) => string | undefined;
};

type MethodMemberOptions = {
    context: ModuleContext;
    scope: InstanceScope;
    callables: Callables;
    renderers: InterfaceMemberRenderers;
    claimedNames: Set<string>;
};

type PropertyMemberOptions = {
    context: ModuleContext;
    iface: GirClass;
    scope: InstanceScope;
    renderers: InterfaceMemberRenderers;
    claimedNames: Set<string>;
};

type InterfaceClassOptions = {
    iface: GirClass;
    className: string;
    callables: Callables;
    gtypeExpr: string | undefined;
    implRef: string;
};

const BRAND_NOTE = [
    "Phantom link to the type a class fills to adopt the interface, which `registerClass` reads",
    "through its `implements` option. It holds no value at runtime. `unknown` asks nothing of the",
    "class, which is what an interface with no slot to fill carries.",
].join("\n");

const generateInterface = (context: ModuleContext, iface: GirClass): void => {
    if (!isEmittableEntity(iface)) {
        return;
    }

    const className = sanitizeTypeIdentifier(iface.name);

    const callables: Callables = {
        constructors: dedupeCallables(iface.constructors),
        functions: dedupeCallables(iface.functions),
        methods: dedupeCallables(iface.methods),
    };

    generateBindings(context, callables);
    const gtypeExpr = renderSourceGtype(context, iface);
    const implRef = appendInterfaceTypes(context, iface, className, callables) ?? "unknown";

    for (const declaration of renderInterfacePropertyDeclarations(context, iface, className)) {
        context.declare(declaration);
    }

    if (gtypeExpr !== undefined) {
        declareInterface(context, { iface, className, callables, gtypeExpr, implRef });

        return;
    }

    const classCode = renderInterfaceClass(context, { iface, className, callables, gtypeExpr, implRef });
    context.declare({
        name: className,
        code: `${getDoc(context.docLinks, iface)}${classCode}\n\nexport type { ${className} as ${privateName(className)} };`,
        owner: iface.name,
    });

    for (const declaration of renderSignalDeclarations(context, iface, className, true)) {
        context.declare(declaration);
    }

    context.declare({
        name: makerName(className),
        code: renderInterfaceMaker(context, iface, className, callables),
    });
};

const declareInterface = (
    context: ModuleContext,
    options: Omit<InterfaceClassOptions, "gtypeExpr"> & { gtypeExpr: string },
): void => {
    const { iface, className, callables } = options;

    for (const declaration of renderSignalDeclarations(context, iface, className, true)) {
        context.declare(declaration);
    }

    context.declare({
        name: makerName(className),
        code: renderInterfaceMaker(context, iface, className, callables),
    });

    generateFoldedInterface(context, options);
};

const generateFoldedInterface = (
    context: ModuleContext,
    options: Omit<InterfaceClassOptions, "gtypeExpr"> & { gtypeExpr: string },
): void => {
    const { iface, className, callables, gtypeExpr, implRef } = options;
    const localName = privateName(className);

    appendInterfaceRegistration(context, {
        className: localName,
        makerName: makerName(className),
        gtypeExpr,
        layout: renderInterfaceLayout(context, iface, callables),
    });

    appendElementMetadata(context, iface);

    const signalRegistration = renderSignalRegistration(context, iface, localName);

    if (signalRegistration !== undefined) {
        context.collectRegistration(signalRegistration);
    }

    const registrations = context.takeRegistrations();
    const classCode = renderInterfaceClass(context, { iface, className, callables, gtypeExpr, implRef }, localName);
    const prototype = renderInterfacePrototype(context, className, localName, callables);

    if (prototype !== undefined) {
        context.module.appendDeclaration({ name: localName, code: prototype, isLocal: true });
    }

    declareFoldedClass({
        context,
        className,
        doc: getDoc(context.docLinks, iface),
        owner: iface.name,
        localDeclaration: classCode,
        registrations,
        hasInstanceInterface: false,
    });
};

const makerName = (className: string): string => `make${className}`;

/** Types the methods `registerInterface` defines on the interface's prototype. */
const renderInterfacePrototype = (
    context: ModuleContext,
    className: string,
    localName: string,
    callables: Callables,
): string | undefined => {
    const scope = instanceScope(className, callables);
    const names = callables.methods
        .map((callable) => resolveInstanceMember(context, callable, scope)?.name)
        .filter((name) => name !== undefined);

    return names.length === 0
        ? undefined
        : `interface ${localName} extends Pick<${className}, ${names.map(sourceStringLiteral).join(" | ")}> {}`;
};

const renderInterfaceLayout = (context: ModuleContext, iface: GirClass, callables: Callables): string | undefined => {
    const vfuncs = renderVfuncMetadata(context, iface);
    const properties = renderSlotBackedProperties(context, iface, callables);

    if (vfuncs === undefined && properties === undefined) {
        return undefined;
    }

    const entries: string[] = [];

    if (vfuncs !== undefined) {
        entries.push(`vfuncs: ${vfuncs},`);
    }

    if (properties !== undefined) {
        entries.push(`properties: ${properties},`);
    }

    return renderBraced(entries.join("\n"));
};

const invokerMembers = (context: ModuleContext, iface: GirClass, callables: Callables): Map<string, string> => {
    const invokers: Set<string> = new Set(
        iface.vfuncs.map((vfunc) => vfunc.invoker).filter((invoker) => invoker !== undefined),
    );

    const members: Map<string, string> = new Map();

    for (const callable of callables.methods) {
        if (invokers.has(callable.name) && isEmittableCallable(context, callable)) {
            members.set(callable.name, methodExportName(callable));
        }
    }

    return members;
};

const renderSlotAccessor = (
    key: string,
    method: string | undefined,
    members: Map<string, string>,
): string | undefined => {
    const member = method === undefined ? undefined : members.get(method);

    return member === undefined ? undefined : `${key}: ${sourceStringLiteral(member)},`;
};

const renderSlotBackedProperty = (property: GirProperty, members: Map<string, string>): string | undefined => {
    const fields = [
        renderSlotAccessor("getter", property.getter, members),
        renderSlotAccessor("setter", property.setter, members),
    ].filter((field) => field !== undefined);

    if (fields.length === 0) {
        return undefined;
    }

    return `${sourceStringLiteral(property.name)}: ${renderBraced(fields.join("\n"))},`;
};

const renderSlotBackedProperties = (
    context: ModuleContext,
    iface: GirClass,
    callables: Callables,
): string | undefined => {
    const members = invokerMembers(context, iface, callables);

    const entries = iface.properties
        .filter((property) => isEmittableProperty(context.library, property))
        .map((property) => renderSlotBackedProperty(property, members))
        .filter((entry) => entry !== undefined);

    return entries.length === 0 ? undefined : renderBraced(entries.join("\n"));
};

const appendInterfaceTypes = (
    context: ModuleContext,
    iface: GirClass,
    className: string,
    callables: Callables,
): string | undefined => {
    const typeCode = renderInterfaceType(context, iface, className, callables);
    context.declare({ name: className, code: typeCode, owner: iface.name });
    const impl = renderInterfaceImplDeclaration(context, iface, className);

    if (impl === undefined) {
        return undefined;
    }

    context.declare(impl);

    return impl.name;
};

/** The type a class fills to adopt the interface, when the interface has vtable slots to fill. */
const renderInterfaceImplDeclaration = (
    context: ModuleContext,
    iface: GirClass,
    className: string,
): Declaration | undefined => {
    const name = implTypeName(context.namespace, className);
    const code = renderInterfaceImplType(context, iface, className, name);

    return code === undefined ? undefined : { name, code, owner: iface.name };
};

const prerequisiteRef = (context: ModuleContext, iface: GirClass, name: string): string | undefined => {
    const ref = resolvePrerequisiteReference(context, name);
    const base = resolveClassOrInterface(context.library, context.namespace.name, name);

    if (ref === undefined || base === undefined) {
        return undefined;
    }

    return omittedTypeRef(ref, prerequisiteConflicts(context, iface, base));
};

const rootPrerequisiteRef = (context: ModuleContext, iface: GirClass): string => {
    const ref = context.qualify("GObject", "Object");
    const base = resolveClassOrInterface(context.library, "GObject", "Object");

    return base === undefined ? ref : omittedTypeRef(ref, prerequisiteConflicts(context, iface, base));
};

const interfaceTypeExtends = (context: ModuleContext, iface: GirClass): string => {
    const refs = iface.prerequisites
        .map((name) => prerequisiteRef(context, iface, name))
        .filter((entry): entry is string => entry !== undefined);

    if (refs.length > 0) {
        return refs.join(", ");
    }

    return rootPrerequisiteRef(context, iface);
};

const renderInterfaceType = (
    context: ModuleContext,
    iface: GirClass,
    className: string,
    callables: Callables,
): string => {
    const members = renderInterfaceTypeMembers(context, iface, callables);

    return `${getDoc(context.docLinks, iface)}${renderBracedOrEmpty(
        `export interface ${className} extends ${context.qualify("GObject", "TypeInstance")}, ` +
            interfaceTypeExtends(context, iface),
        members.join("\n"),
    )}`;
};

const implTypeName = (namespace: GirNamespace, className: string): string => {
    const taken = declaredTypeNames(namespace);
    let name = `${className}Impl`;

    while (taken.has(name)) {
        name += "Impl";
    }

    return name;
};

const implTypeNote = (className: string, implName: string): string =>
    [
        `Implementer side of \`${className}\`: the vtable slots a class fills to adopt the interface.`,
        "",
        `Declare it with \`implements ${implName}\` on a class passed to \`registerClass\``,
        `with \`${className}\` in \`implements\`. The interface's methods, properties, and signals come from`,
        "GLib dispatch, so they are not part of this type.",
        "",
        "Every slot is optional: an unfilled one keeps whatever the interface installs by default, and a",
        "GIR update can add one. Declaring a slot pins its signature; declaring it as a class field rather",
        "than a method satisfies this type but never reaches the vtable. A class that fills none of the",
        `slots, such as one that only overrides the interface's properties, leaves out \`implements ${implName}\`:`,
        "TypeScript rejects a class that shares no member with a type whose members are all optional.",
    ].join("\n");

const implPrerequisiteRefs = (context: ModuleContext, iface: GirClass): string[] => {
    const prerequisites = resolveInterfaces(context.library, context.namespace.name, iface.prerequisites);
    const refs: string[] = [];

    for (const prerequisite of prerequisites) {
        if (!hasCallableVfuncSlots(context, prerequisite.namespaceName, prerequisite.klass)) {
            continue;
        }

        const name = implTypeName(prerequisite.namespace, sanitizeTypeIdentifier(prerequisite.klass.name));
        refs.push(context.qualify(prerequisite.namespaceName, name));
    }

    return refs;
};

const implTypeExtends = (context: ModuleContext, iface: GirClass): string => {
    const refs = implPrerequisiteRefs(context, iface);

    return refs.length > 0 ? ` extends ${refs.join(", ")}` : "";
};

const interfaceVfuncMembers = (context: ModuleContext, iface: GirClass, mode: VfuncMemberMode): string[] =>
    renderVfuncMembers({ context, klass: iface, mode });

const renderInterfaceImplType = (
    context: ModuleContext,
    iface: GirClass,
    className: string,
    implName: string,
): string | undefined => {
    const members = interfaceVfuncMembers(context, iface, "requirement");

    if (members.length === 0) {
        return undefined;
    }

    const doc = renderJsDoc(
        iface.doc,
        implTypeNote(className, implName),
        annotationSpec(context.docLinks, iface.annotations),
    );

    const body = renderBracedOrEmpty(
        `export interface ${implName}${implTypeExtends(context, iface)}`,
        members.join("\n"),
    );

    return `${doc}${body}`;
};

const collectMethodMembers = (options: MethodMemberOptions): string[] => {
    const { context, scope, callables, renderers, claimedNames } = options;
    const members: string[] = [];

    for (const callable of callables.methods) {
        const block = renderers.renderMethod(context, callable, scope);

        if (block === undefined) {
            continue;
        }

        members.push(block);
        claimedNames.add(methodExportName(callable));
    }

    return members;
};

const collectPropertyMembers = (options: PropertyMemberOptions): string[] => {
    const { context, iface, renderers, claimedNames } = options;
    const members: string[] = [];

    for (const property of iface.properties) {
        const block = renderers.renderProperty({ context, property, claimedNames });

        if (block !== undefined) {
            members.push(block);
        }
    }

    return members;
};

const renderInterfaceMembers = (
    context: ModuleContext,
    iface: GirClass,
    callables: Callables,
    renderers: InterfaceMemberRenderers,
): string[] => {
    const className = sanitizeTypeIdentifier(iface.name);
    const scope = instanceScope(className, callables);
    const claimedNames: Set<string> = new Set();
    const methodMembers = collectMethodMembers({ context, scope, callables, renderers, claimedNames });
    const propertyMembers = collectPropertyMembers({ context, iface, scope, renderers, claimedNames });

    return [...methodMembers, ...propertyMembers];
};

const renderInterfaceTypeMembers = (context: ModuleContext, iface: GirClass, callables: Callables): string[] => [
    nativeIdentityMember(context, iface.name),
    ...renderInterfaceMembers(context, iface, callables, {
        renderMethod: renderInstanceMethodSignature,
        renderProperty: renderPropertyAccessorSignature,
    }),
    ...interfaceVfuncMembers(context, iface, "signature"),
];

const renderInterfaceClass = (context: ModuleContext, options: InterfaceClassOptions, localName?: string): string => {
    const { className, callables, gtypeExpr, implRef } = options;
    const members: string[] = [];

    if (gtypeExpr !== undefined) {
        members.push(gtypeMemberDeclaration(context));
    }

    members.push(
        renderInterfaceGuard(context, className),
        ...renderStaticHead(context, callables, className),
        renderInterfaceBrand(context, className, implRef),
    );
    const head = localName === undefined ? `export abstract class ${className}` : `abstract class ${localName}`;

    return renderBracedOrEmpty(head, members.join("\n\n"));
};

const renderInterfaceGuard = (context: ModuleContext, className: string): string => {
    const qualified = `${context.namespace.name}.${className}`;

    const message =
        `Cannot construct ${qualified} with new: an interface describes what a class implements, ` +
        "so it has no instances of its own.";
    const doc = renderRejectingConstructorDoc(context, className, message);

    return `${doc}${renderBlock("constructor()", `throw new globalThis.Error(${sourceStringLiteral(message)});`)}`;
};

const renderInterfaceBrand = (context: ModuleContext, className: string, implRef: string): string => {
    const local = context.addRuntimeTypeImport("Interface");

    return (
        `${renderJsDoc(undefined, BRAND_NOTE, { links: context.docLinks })}declare static __impl__: ` +
        `${local}<${implRef}, ${className}>["__impl__"];`
    );
};

const renderInterfaceMaker = (
    context: ModuleContext,
    iface: GirClass,
    className: string,
    callables: Callables,
): string => {
    context.addRuntimeTypeImport("Mixin");
    const members = renderInterfaceInstanceMembers(context, iface, callables);
    const classExpression = renderBracedOrEmpty("class extends Base", members.join("\n\n"));
    const layer = renderInterfaceExtension(context, className, classExpression);

    return `${getDoc(context.docLinks, iface)}export const ${makerName(className)}: Mixin = (Base) =>\n${layer};`;
};

const renderInterfaceExtension = (context: ModuleContext, className: string, classExpression: string): string => {
    const extension = interfaceExtension(namespaceDirectory(context.namespace), className);

    if (extension === undefined) {
        return classExpression;
    }

    const local = `Override${context.namespace.name}${extension.name.charAt(0).toUpperCase()}${extension.name.slice(1)}`;
    context.module.imports.addNamed(extension.module, extension.name, false, local);

    return `${local}(${classExpression})`;
};

const MIXIN_RECEIVER_MEMBERS: Set<string> = new Set(["connect", "emit"]);

const renderMixinInstanceMember: InstanceMemberRenderer = (context, callable, scope) =>
    MIXIN_RECEIVER_MEMBERS.has(methodExportName(callable))
        ? renderShadowingClassInstanceMember(context, callable, scope)
        : renderClassInstanceMember(context, callable, scope);

const renderInterfaceInstanceMembers = (context: ModuleContext, iface: GirClass, callables: Callables): string[] => [
    ...renderInterfaceMembers(context, iface, callables, {
        renderMethod: renderMixinInstanceMember,
        renderProperty: renderPropertyAccessor,
    }),
    ...interfaceVfuncMembers(context, iface, "implementation"),
    ...renderSignalMembers(context, iface),
];

export { generateInterface, renderInterfaceGuard, renderInterfaceImplDeclaration };
