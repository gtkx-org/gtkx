import { sanitizeTypeIdentifier, sourceStringLiteral, toCamelIdentifier } from "@gtkx/utils";
import type { GirClass } from "../../gir/class.js";
import type { GirFunction } from "../../gir/function.js";
import type { Library } from "../../gir/library.js";
import type { GirRecord } from "../../gir/record.js";
import type { ModuleContext } from "../../writer/context.js";
import {
    ancestorClassMethodNames,
    collectInheritedMethods,
    collectInheritedPropertyTypes,
    collectInterfaceMergeOmissions,
    collectNarrowedProperties,
    hasNaturalClassChainMember,
    hasNaturalMember,
    naturalSignalMemberNames,
    shadowedInstanceMemberName,
} from "../../analysis/inheritance.js";
import {
    type ClaimedMembers,
    claimInterfaceMembers,
    claimNarrowedVfuncs,
    inheritedMembers,
    interfaceConflicts,
    omittedKeys,
    omittedTypeRef,
    precedentInterfaceMethods,
} from "../../analysis/interface-conflicts.js";
import { redeclaredInterfaceMethods } from "../../analysis/redeclared-methods.js";
import { ancestorChain, getParentRef, type ResolvedAncestor } from "../../gir/ancestry.js";
import { isEmittableEntity } from "../../gir/emittable.js";
import { declaredFunctionName } from "../../gir/function.js";
import { indentMembers, privateName, renderBlock } from "../../writer/emit.js";
import {
    type Callables,
    constructorMemberName,
    dedupeCallables,
    generateBindings,
    type InstanceScope,
    instanceScope,
    isEmittableCallable,
    renderClassInstanceMember,
    renderInstanceMethodSignature,
    renderShadowingClassInstanceMember,
    renderShadowingInstanceMethodSignature,
    renderStaticHead,
    staticMembers,
} from "./callables.js";
import {
    isAbstractClass,
    isFundamentalClass,
    renderClassConstructor,
    renderClassConstructorDoc,
    renderConstructorPropsInterface,
} from "./constructor-props.js";
import { getDoc } from "./doc-spec.js";
import { appendElementMetadata } from "./element-metadata.js";
import { declareFoldedClass } from "./folded.js";
import { gtypeMemberDeclaration, hasSourceGtype, renderSourceGtype } from "./gtype-binding.js";
import { memberName, methodExportName } from "./method.js";
import { nativeIdentityMember } from "./native-instance.js";
import { appendReadablePropertyRegistration, renderPropertyDeclarations } from "./properties.js";
import { renderAccessorPairSignature, renderResolvedPropertyAccessor, resolveAccessor } from "./property-accessor.js";
import { type FieldOwner, renderRecordFieldAccessor } from "./record-field-accessor.js";
import { computeRecordFieldSlots, type RecordFieldSlot } from "./record-layout.js";
import { appendWrapperClassRegistration } from "./registration.js";
import { renderSignalDeclarations, renderSignalMembers, renderSignalRegistration } from "./signal.js";
import { renderUnfillableSlots, renderVfuncMembers, renderVfuncMetadata, unfillableSlotNames } from "./vtable.js";

type ImplementedRef = {
    typeRef: string;
    makerRef: string;
    interfaceKlass: GirClass;
    interfaceNamespace: string;
    isRegistered: boolean;
    conflicts: string[];
    signalMembers: string[];
    precedentMethods: GirFunction[];
    narrowedVfuncs: Map<string, string>;
};

type MemberDeclarationsOptions = {
    context: ModuleContext;
    klass: GirClass;
    className: string;
    implemented: ImplementedRef[];
};

type ClassMembers = { members: string[] };

type ImplementedRefOptions = {
    context: ModuleContext;
    klass: GirClass;
    name: string;
    inherited: Set<string>;
    claimed: ClaimedMembers;
};

type AppendInstanceMethodsOptions = {
    context: ModuleContext;
    methods: GirFunction[];
    scope: InstanceScope;
    members: string[];
    claimedNames: Set<string>;
    shadowedNames: Set<string>;
};

type ClassDeclarationOptions = {
    klass: GirClass;
    className: string;
    heritage: string;
    body: string;
    implemented: ImplementedRef[];
};

type MixinRegistrationOptions = {
    context: ModuleContext;
    targetName: string;
    runtimeName: "installInterfaces" | "installMixins";
    refs: string[];
    overrides: string[];
};

type InterfaceMerge = { typeRef: string; members: string[] };

type ExtendsClauseOptions = {
    context: ModuleContext;
    parentExpression: string | undefined;
    klass: GirClass;
    callables: Callables;
};

const CLASS_STRUCT_DEPRECATION =
    "/** @deprecated Since 2.19. Use the type of the class struct, such as `Gtk.WidgetClass`. It will be removed in " +
    "3.0. */";

const SIGNAL_MEMBER_NAMES = ["connect", "disconnect", "emit", "off", "on", "once"];

const overrideNames = (ref: ImplementedRef): string[] => [
    ...ref.signalMembers,
    ...ref.precedentMethods.map(methodExportName),
];

const generateClass = (context: ModuleContext, klass: GirClass): void => {
    if (!isEmittableEntity(klass)) {
        return;
    }

    const className = sanitizeTypeIdentifier(klass.name);

    const callables: Callables = {
        constructors: dedupeCallables(klass.constructors),
        functions: dedupeCallables(klass.functions),
        methods: dedupeCallables(klass.methods),
    };

    generateBindings(context, callables, instanceScope(className, callables));
    const parentExpression = resolveParent(context, klass);
    const implemented = resolveImplementedRefs(context, klass);
    const heritage = renderExtendsClause({ context, parentExpression, klass, callables });
    const { members } = renderClassMembers(context, klass, callables, parentExpression !== undefined);
    const body = indentMembers(members);
    declareClass(context, { klass, className, heritage, body, implemented });

    context.declare({
        name: `${className}ConstructorProps`,
        code: renderConstructorPropsInterface(context, klass, className),
    });

    appendMemberDeclarations({ context, klass, className, implemented });

    if (klass.glibTypeName !== undefined && klass.glibGetType !== undefined && !isFundamentalClass(context, klass)) {
        context.generatedClasses.push({ className, glibTypeName: klass.glibTypeName });
    }
};

const classModifier = (context: ModuleContext, klass: GirClass): string =>
    isAbstractClass(context, klass) ? "abstract " : "";

const declareClass = (context: ModuleContext, options: ClassDeclarationOptions): void => {
    const { klass, className, heritage, body, implemented } = options;
    const localName = privateName(className);
    const heritageBase = klass.isInstanceless ? "" : ` extends ${context.qualify("GObject", "TypeInstance")}`;
    const identity = nativeIdentityMember(context, klass.name);

    context.module.appendDeclaration({
        name: localName,
        code: `interface ${localName}${heritageBase} {\n    ${identity}\n}`,
        isLocal: true,
    });

    appendInstallMixins(context, localName, implemented);
    appendClassRegistrations(context, klass, localName);
    const signalRegistration = renderSignalRegistration(context, klass, localName);

    if (signalRegistration !== undefined) {
        context.collectRegistration(signalRegistration);
    }

    const registrations = context.takeRegistrations();

    declareFoldedClass({
        context,
        className,
        doc: getDoc(context.docLinks, klass),
        owner: klass.name,
        localDeclaration: `${classModifier(context, klass)}class ${localName}${heritage} {\n${body}\n}`,
        registrations,
        constructorDoc: renderClassConstructorDoc(context, klass, className),
    });
};

const appendMemberDeclarations = (options: MemberDeclarationsOptions): void => {
    const { context, klass, className, implemented } = options;

    for (const declaration of renderPropertyDeclarations(context, klass, className)) {
        context.declare(declaration);
    }

    for (const declaration of renderSignalDeclarations(context, klass, className, false)) {
        context.declare(declaration);
    }

    appendClassStructDeclaration(context, klass, className, implemented);
    appendUnfillableSlotDeclaration(context, klass, className);
    appendInterfaceMerge(context, klass, className, implemented);
};

const appendInterfaceMerge = (
    context: ModuleContext,
    klass: GirClass,
    className: string,
    implemented: ImplementedRef[],
): void => {
    if (implemented.length === 0) {
        return;
    }

    const merges = implemented.map((ref) => interfaceMerge(context, klass, ref));
    const narrowedVfuncs = new Map(implemented.flatMap((ref) => [...ref.narrowedVfuncs]));

    const members = [
        ...collectNarrowedProperties(context, klass).map(renderAccessorPairSignature),
        ...narrowedVfuncs.values(),
        ...merges.flatMap((merge) => merge.members),
    ];

    const body = members.length === 0 ? "{}" : `{\n${indentMembers(members)}\n}`;

    context.declare({
        name: className,
        code: `export interface ${className} extends ${merges.map((merge) => merge.typeRef).join(", ")} ${body}`,
    });
};

const instanceMethodCollisions = (context: ModuleContext, klass: GirClass, methods: GirFunction[]): Set<string> => {
    const inheritedMethods = collectInheritedMethods(context, klass);
    const scope = instanceScope(klass.name, klass);

    return new Set(
        methods
            .filter((callable) => isEmittableCallable(context, callable))
            .map((callable) => shadowedInstanceMemberName(context, callable, scope, inheritedMethods))
            .filter((name): name is string => name !== undefined),
    );
};

const renderClassMembers = (
    context: ModuleContext,
    klass: GirClass,
    callables: Callables,
    hasParent: boolean,
): ClassMembers => {
    const className = sanitizeTypeIdentifier(klass.name);
    const members: string[] = [gtypeMemberDeclaration(context)];
    const constructorBlock = renderClassConstructor(context, { klass, className, hasParent, callables });

    if (constructorBlock !== undefined) {
        members.push(constructorBlock);
    }

    const claimedNames: Set<string> = new Set();
    members.push(...renderStaticHead(context, callables, className));
    const scope = instanceScope(className, callables);
    const shadowedNames = instanceMethodCollisions(context, klass, callables.methods);
    appendInstanceMethods({ context, methods: callables.methods, scope, members, claimedNames, shadowedNames });
    members.push(...renderVfuncMembers({ context, klass, mode: "implementation" }));
    const inheritedPropertyTypes = collectInheritedPropertyTypes(context, klass);
    const inheritedNames = ancestorClassMethodNames(context, klass);
    const owner = { name: privateName(className), methodByName: scope.methodByName, claimedNames, shadowedNames };

    for (const property of klass.properties) {
        const inheritedTypes = inheritedPropertyTypes.get(toCamelIdentifier(property.name));

        const accessor = resolveAccessor({
            context,
            property,
            claimedNames,
            inheritedTypes,
            inheritedNames,
        });

        if (accessor === undefined) {
            continue;
        }

        members.push(renderResolvedPropertyAccessor(context, property, accessor, owner));
    }

    for (const slot of instanceFieldSlots(context, klass)) {
        const block = renderRecordFieldAccessor(context, slot, claimedNames, instanceFieldOwner(klass));

        if (block !== undefined) {
            members.push(block);
        }
    }

    members.push(...renderSignalMembers(context, klass));

    return { members };
};

const instanceFieldSlots = (context: ModuleContext, klass: GirClass): RecordFieldSlot[] =>
    isFundamentalClass(context, klass) ? computeRecordFieldSlots(context, klass.fields).slots.slice(1) : [];

const instanceFieldOwner = (klass: GirClass): FieldOwner => ({
    fields: klass.fields,
    isRefCounted: true,
    writableFields: [],
    settableFields: undefined,
    nonNullFields: [],
    isCallState: false,
    isClassStruct: false,
    tagField: undefined,
    readableMembers: undefined,
});

const appendInstanceMethods = (options: AppendInstanceMethodsOptions): void => {
    const { context, methods, scope, members, claimedNames, shadowedNames } = options;

    for (const callable of methods) {
        const render = shadowedNames.has(methodExportName(callable))
            ? renderShadowingClassInstanceMember
            : renderClassInstanceMember;

        const block = render(context, callable, scope);

        if (block === undefined) {
            continue;
        }

        const name = methodExportName(callable);
        members.push(block);
        claimedNames.add(name);
    }
};

const appendMixinRegistration = (options: MixinRegistrationOptions): void => {
    const { context, targetName, runtimeName, refs, overrides } = options;

    if (refs.length === 0) {
        return;
    }

    const register = context.addRuntimeInternalImport(runtimeName);
    const overrideArg = overrides.length === 0 ? "" : `, [${overrides.map((name) => JSON.stringify(name)).join(", ")}]`;
    context.collectRegistration(`${register}(${targetName}, [${refs.join(", ")}]${overrideArg});`);
};

const appendInstallMixins = (context: ModuleContext, targetName: string, implemented: ImplementedRef[]): void => {
    const registered = implemented.filter((ref) => ref.isRegistered);
    const unregistered = implemented.filter((ref) => !ref.isRegistered);

    appendMixinRegistration({
        context,
        targetName,
        runtimeName: "installInterfaces",
        refs: registered.map((ref) => ref.typeRef),
        overrides: [...new Set(registered.flatMap(overrideNames))],
    });

    appendMixinRegistration({
        context,
        targetName,
        runtimeName: "installMixins",
        refs: unregistered.map((ref) => ref.makerRef),
        overrides: [...new Set(unregistered.flatMap(overrideNames))],
    });
};

const appendClassRegistrations = (context: ModuleContext, klass: GirClass, targetName: string): void => {
    const gtypeExpr = renderSourceGtype(context, klass);

    appendWrapperClassRegistration(context, {
        className: targetName,
        gtypeExpr,
        vfuncs: renderVfuncMetadata(context, klass),
    });

    if (gtypeExpr !== undefined) {
        appendElementMetadata(context, klass);
    }

    const unfillableSlots = renderUnfillableSlots(context, klass);

    if (unfillableSlots !== undefined) {
        const registerUnfillableSlots = context.addRuntimeInternalImport("registerUnfillableSlots");
        context.collectRegistration(`${registerUnfillableSlots}(${targetName}, ${unfillableSlots});`);
    }

    appendReadablePropertyRegistration(context, klass, targetName);
    appendClassStructRegistration(context, klass, targetName);
};

const registeredClassStruct = (library: Library, { klass, namespace }: ResolvedAncestor): GirRecord | undefined => {
    const typeStruct = klass.glibTypeStruct;

    if (!isEmittableEntity(klass) || typeStruct === undefined || !hasSourceGtype(namespace, klass)) {
        return undefined;
    }

    const resolved = library.resolveType(namespace.name, typeStruct);

    return resolved?.kind === "record" && isEmittableEntity(resolved.value) ? resolved.value : undefined;
};

const appendClassStructRegistration = (context: ModuleContext, klass: GirClass, targetName: string): void => {
    const record = registeredClassStruct(context.library, ownAncestor(context, klass));

    if (record === undefined) {
        return;
    }

    const registerClassStruct = context.addRuntimeInternalImport("registerClassStruct");
    context.collectRegistration(`${registerClassStruct}(${targetName}, ${sanitizeTypeIdentifier(record.name)});`);
};

const appendClassStructDeclaration = (
    context: ModuleContext,
    klass: GirClass,
    className: string,
    implemented: ImplementedRef[],
): void => {
    const record = registeredClassStruct(context.library, ownAncestor(context, klass));
    const parent = getParentRef(klass);

    const hasInheritedStruct = ancestorChain(context.library, klass, context.namespace.name)
        .drop(1)
        .some((ancestor) => registeredClassStruct(context.library, ancestor) !== undefined);

    const structParent = hasInheritedStruct ? parent : undefined;

    if (record === undefined && (implemented.length === 0 || structParent === undefined)) {
        return;
    }

    const classStruct = context.addRuntimeInternalImport("classStruct");
    const own = record === undefined ? [] : [sanitizeTypeIdentifier(record.name)];

    const inherited =
        structParent === undefined
            ? []
            : [
                  `NonNullable<${context.qualify(structParent.namespaceName ?? context.namespace.name, sanitizeTypeIdentifier(structParent.typeName))}[typeof ${classStruct}]>`,
              ];

    context.declare({
        name: className,
        code: renderBlock(
            `export interface ${className}`,
            [
                "/** The class struct `classInit` receives for a subclass. */",
                `[${classStruct}]?: ${[...own, ...inherited].join(" & ")};`,
                CLASS_STRUCT_DEPRECATION,
                `__classStruct__?: ${className}[typeof ${classStruct}];`,
            ].join("\n"),
        ),
    });
};

const appendUnfillableSlotDeclaration = (context: ModuleContext, klass: GirClass, className: string): void => {
    const [own = [], ...inherited] = Array.from(
        ancestorChain(context.library, klass, context.namespace.name),
        (ancestor) => unfillableSlotNames(context, ancestor.namespaceName, ancestor.klass),
    );

    if (own.length === 0 && inherited.flat().length === 0) {
        return;
    }

    const unfillableSlots = context.addRuntimeInternalImport("unfillableSlots");

    context.declare({
        name: className,
        code: `export interface ${className} {\n    [${unfillableSlots}]?: ${own.map(sourceStringLiteral).join(" | ") || "never"};\n}`,
    });
};

const ownAncestor = (context: ModuleContext, klass: GirClass): ResolvedAncestor => ({
    klass,
    namespace: context.namespace,
    namespaceName: context.namespace.name,
});

const addAncestorInterfaceKeys = (context: ModuleContext, ancestor: ResolvedAncestor, keys: Set<string>): void => {
    for (const name of ancestor.klass.implements) {
        const resolved = context.library.resolveType(ancestor.namespaceName, name);

        if (resolved?.kind === "interface") {
            keys.add(`${resolved.namespace.name}.${resolved.value.name}`);
        }
    }
};

const inheritedInterfaceKeys = (context: ModuleContext, klass: GirClass): Set<string> => {
    const keys: Set<string> = new Set();

    if (klass.parent === undefined) {
        return keys;
    }

    const parent = context.library.resolveType(context.namespace.name, klass.parent);

    if (parent?.kind !== "class") {
        return keys;
    }

    for (const ancestor of ancestorChain(context.library, parent.value, parent.namespace.name)) {
        addAncestorInterfaceKeys(context, ancestor, keys);
    }

    return keys;
};

const redeclaredMethodMembers = (
    context: ModuleContext,
    klass: GirClass,
    ref: ImplementedRef,
    mergeOmissions: string[],
): string[] => {
    if (mergeOmissions.length === 0) {
        return [];
    }

    return redeclaredInterfaceMethods(context, klass, {
        klass: ref.interfaceKlass,
        namespaceName: ref.interfaceNamespace,
    })
        .filter(({ method }) => !mergeOmissions.includes(methodExportName(method)))
        .map(({ owner, method }) => renderInstanceMethodSignature(context, method, instanceScope(owner.name, owner)))
        .filter((member): member is string => member !== undefined);
};

const interfaceMerge = (context: ModuleContext, klass: GirClass, ref: ImplementedRef): InterfaceMerge => {
    const omissions = collectInterfaceMergeOmissions(context, klass, {
        klass: ref.interfaceKlass,
        namespaceName: ref.interfaceNamespace,
    });

    const mergeOmissions = [...omissions, ...ref.conflicts];

    if (mergeOmissions.length > 0 && !hasNaturalMember(context, ref.interfaceKlass, "emit")) {
        mergeOmissions.push("emit");
    }

    const scope = instanceScope(ref.interfaceKlass.name, ref.interfaceKlass);

    const precedentMembers = ref.precedentMethods
        .filter((method) => mergeOmissions.includes(methodExportName(method)))
        .map((method) => renderShadowingInstanceMethodSignature(context, method, scope))
        .filter((member): member is string => member !== undefined);

    return {
        typeRef: omittedTypeRef(ref.typeRef, mergeOmissions),
        members: [...precedentMembers, ...redeclaredMethodMembers(context, klass, ref, mergeOmissions)],
    };
};

const implementedRefFor = (options: ImplementedRefOptions): ImplementedRef | undefined => {
    const { context, klass, name, inherited } = options;
    const resolved = context.library.resolveType(context.namespace.name, name);

    if (resolved?.kind !== "interface" || !isEmittableEntity(resolved.value)) {
        return undefined;
    }

    if (inherited.has(`${resolved.namespace.name}.${resolved.value.name}`)) {
        return undefined;
    }

    const typeName = sanitizeTypeIdentifier(resolved.value.name);

    const conflictOptions = {
        context,
        klass,
        iface: resolved.value,
        ifaceNamespace: resolved.namespace.name,
    };

    const classSignalMembers = SIGNAL_MEMBER_NAMES.filter((member) =>
        hasNaturalClassChainMember(context, klass, member),
    );

    const narrowedVfuncs = claimNarrowedVfuncs(conflictOptions, options.claimed);
    const conflicts = [...new Set([...interfaceConflicts(conflictOptions, options.claimed), ...classSignalMembers])];
    const precedentMethods = precedentInterfaceMethods(conflictOptions, options.claimed);
    claimInterfaceMembers(conflictOptions, options.claimed);

    return {
        typeRef: context.qualify(resolved.namespace.name, typeName),
        makerRef: context.qualify(resolved.namespace.name, `make${typeName}`),
        interfaceKlass: resolved.value,
        interfaceNamespace: resolved.namespace.name,
        isRegistered: hasSourceGtype(resolved.namespace, resolved.value),
        conflicts,
        signalMembers: naturalSignalMemberNames(context, resolved.value).filter(
            (member) => !hasNaturalClassChainMember(context, klass, member),
        ),
        precedentMethods,
        narrowedVfuncs,
    };
};

const resolveImplementedRefs = (context: ModuleContext, klass: GirClass): ImplementedRef[] => {
    const inherited = inheritedInterfaceKeys(context, klass);
    const claimed = inheritedMembers(context, klass);
    const refs: ImplementedRef[] = [];

    for (const name of klass.implements) {
        const ref = implementedRefFor({ context, klass, name, inherited, claimed });

        if (ref !== undefined) {
            refs.push(ref);
        }
    }

    return refs;
};

const classCallables = (klass: GirClass): Callables => ({
    constructors: klass.constructors,
    functions: klass.functions,
    methods: klass.methods,
});

const resolveParentClass = (context: ModuleContext, klass: GirClass): ResolvedAncestor | undefined => {
    const parent = getParentRef(klass);

    if (parent === undefined) {
        return undefined;
    }

    const resolved = context.library.resolveType(parent.namespaceName ?? context.namespace.name, parent.typeName);

    return resolved?.kind === "class"
        ? { klass: resolved.value, namespace: resolved.namespace, namespaceName: resolved.namespace.name }
        : undefined;
};

const addAncestorStatics = (context: ModuleContext, klass: GirClass, table: Map<string, GirFunction>): void => {
    const members = staticMembers(context, classCallables(klass));

    for (const member of members) {
        if (!table.has(member.name)) {
            table.set(member.name, member.callable);
        }
    }
};

const inheritedStatics = (context: ModuleContext, klass: GirClass): Map<string, GirFunction> => {
    const table: Map<string, GirFunction> = new Map();
    const parent = resolveParentClass(context, klass);

    if (parent === undefined) {
        return table;
    }

    for (const ancestor of ancestorChain(context.library, parent.klass, parent.namespaceName)) {
        addAncestorStatics(context, ancestor.klass, table);
    }

    return table;
};

const shadowedStaticNames = (context: ModuleContext, klass: GirClass, callables: Callables): string[] => {
    const inherited = inheritedStatics(context, klass);

    const shadowed = staticMembers(context, callables)
        .filter((member) => inherited.has(member.name))
        .map((member) => member.name);

    const constructorAliases = callables.constructors
        .filter((callable) => declaredFunctionName(callable) !== callable.name)
        .map((callable) => constructorMemberName(declaredFunctionName(callable)))
        .filter((name): name is string => name !== undefined);

    const functionAliases = callables.functions
        .filter((callable) => declaredFunctionName(callable) !== callable.name)
        .map((callable) => memberName(declaredFunctionName(callable)));

    return [...new Set([...shadowed, ...constructorAliases, ...functionAliases])];
};

const renderExtendsClause = (options: ExtendsClauseOptions): string => {
    const { context, parentExpression, klass, callables } = options;

    if (parentExpression === undefined) {
        return "";
    }

    const staticNames = shadowedStaticNames(context, klass, callables);

    if (staticNames.length === 0) {
        return ` extends ${parentExpression}`;
    }

    const className = sanitizeTypeIdentifier(klass.name);
    const baseName = privateName(`${className}$Base`);

    const staticBaseType =
        `${context.addRuntimeTypeImport("StaticBase")}<` + `typeof ${parentExpression}, ${omittedKeys(staticNames)}>`;

    context.module.appendDeclaration({
        name: baseName,
        code: `const ${baseName}: ${staticBaseType} = ${parentExpression};`,
        isLocal: true,
    });

    return ` extends ${baseName}`;
};

const resolveParent = (context: ModuleContext, klass: GirClass): string | undefined => {
    const parent = getParentRef(klass);

    if (parent === undefined) {
        return undefined;
    }

    const qualified = context.qualify(
        parent.namespaceName ?? context.namespace.name,
        sanitizeTypeIdentifier(parent.typeName),
    );

    return context.hoistBaseRef(qualified);
};

export { generateClass, instanceFieldOwner, instanceFieldSlots };
