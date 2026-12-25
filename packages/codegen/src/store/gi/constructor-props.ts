import { sourceStringLiteral, toCamelIdentifier, uniqBy } from "@gtkx/utils";
import type { GirClass } from "../../gir/class.js";
import type { GirFunction } from "../../gir/function.js";
import type { ModuleContext } from "../../writer/context.js";
import { constructPropAlternatives, requiredConstructPropNames } from "../../analysis/construct-properties.js";
import { renderDescriptor } from "../../analysis/descriptor-render.js";
import { collectInterfaceProperties } from "../../analysis/inheritance.js";
import { inputParameters, parameterIdentifier } from "../../analysis/param-structure.js";
import { isEmittableProperty } from "../../analysis/property-admission.js";
import { renderParameterTsType } from "../../analysis/ts-type.js";
import { isScalarRef } from "../../analysis/type-shape.js";
import { ancestorChain, resolveInterfaces } from "../../gir/ancestry.js";
import { CONSTRUCT_NULLABILITY_OVERRIDES } from "../../gir/nullability-overrides.js";
import { type GirProperty, isConstructableProperty } from "../../gir/property.js";
import { renderJsDoc } from "../../writer/doc.js";
import { privateName, renderBlock, renderBraced, renderBracedOrEmpty } from "../../writer/emit.js";
import { type Callables, matchStaticFinishFunction, staticMembers } from "./callables.js";
import { parentCompanionRef } from "./companion.js";
import { getDoc } from "./doc-spec.js";
import { isAsyncReadyCallback } from "./method.js";
import { isNullablePropertyWrite } from "./property-accessor.js";

type ClassConstructorSpec = {
    klass: GirClass;
    className: string;
    hasParent: boolean;
    callables: Callables;
};

const constructablePropNames = (klass: GirClass): string[] =>
    klass.properties.filter(isConstructableProperty).map((property) => toCamelIdentifier(property.name));

const ancestorConstructablePropNames = (context: ModuleContext, klass: GirClass): Set<string> => {
    const names: Set<string> = new Set();

    for (const { klass: ancestor } of ancestorChain(context.library, klass, context.namespace.name)) {
        if (ancestor === klass) {
            continue;
        }

        for (const name of constructablePropNames(ancestor)) {
            names.add(name);
        }
    }

    return names;
};

const collectConstructableProps = (context: ModuleContext, klass: GirClass): GirProperty[] => {
    const inherited = ancestorConstructablePropNames(context, klass);

    return uniqBy(
        [...klass.properties, ...collectInterfaceProperties(context, klass).map((entry) => entry.property)]
            .filter(isConstructableProperty)
            .filter((property) => !inherited.has(toCamelIdentifier(property.name))),
        (property) => toCamelIdentifier(property.name),
    );
};

/** Whether the constructor prop of `property` takes `null`: it is optional, and its construct-time write takes `null`. */
const isNullableConstructorProp = (
    context: ModuleContext,
    klass: GirClass,
    property: GirProperty,
    required: ReadonlySet<string>,
): boolean =>
    !required.has(toCamelIdentifier(property.name)) &&
    (CONSTRUCT_NULLABILITY_OVERRIDES.get(`${context.namespace.name}.${klass.name}:${property.name}`) ??
        isNullablePropertyWrite(context, property));

/** The properties each set of alternatives `klass` must be constructed with one of names, found on it or an ancestor. */
const alternativeProps = (context: ModuleContext, klass: GirClass): GirProperty[][] => {
    const properties = [...ancestorChain(context.library, klass, context.namespace.name)].flatMap(
        ({ klass: ancestor }) => ancestor.properties,
    );

    return constructPropAlternatives(context.library, klass, context.namespace.name).map((names) =>
        properties.filter((property) => names.includes(toCamelIdentifier(property.name))),
    );
};

const DISJUNCTION_FORMAT = new Intl.ListFormat("en", { type: "disjunction" });
const CONJUNCTION_FORMAT = new Intl.ListFormat("en", { type: "conjunction" });

const codeName = (name: string): string => `\`${name}\``;

/**
 * The JSDoc of a constructor that creates an instance and sets the properties or fields its `props` gives, and throws
 * when `props` lacks one of the `required` properties or every property of one set of `alternatives`.
 */
const renderPropsConstructorDoc = (
    context: ModuleContext,
    className: string,
    settings: "fields" | "properties",
    required: ReadonlySet<string> = new Set(),
    alternatives: GirProperty[][] = [],
): string => {
    const missing = [
        ...[...required].map(codeName),
        ...alternatives.map(
            (group) =>
                `every one of ${CONJUNCTION_FORMAT.format(group.map((property) => codeName(toCamelIdentifier(property.name))))}`,
        ),
    ];
    const refusal =
        missing.length === 0
            ? ""
            : ` It throws a \`TypeError\` when \`props\` lacks ${DISJUNCTION_FORMAT.format(missing)}.`;

    return renderJsDoc(
        undefined,
        `\`new ${context.namespace.name}.${className}(props)\` creates an instance and sets the ${settings} that ` +
            `\`props\` gives.${refusal}`,
        { links: context.docLinks },
    );
};

/** The JSDoc of a constructor that throws an `Error` with `message` instead of creating an instance. */
const renderRejectingConstructorDoc = (context: ModuleContext, className: string, message: string): string =>
    renderJsDoc(undefined, `\`new ${context.namespace.name}.${className}()\` throws an \`Error\`: ${message}`, {
        links: context.docLinks,
    });

/** The JSDoc of the interface naming what a constructor's `props` sets, `fields` for a record. */
const renderConstructorPropsDoc = (
    context: ModuleContext,
    className: string,
    settings: "fields" | "properties",
): string =>
    renderJsDoc(
        undefined,
        `The ${settings} that \`props\` sets when a \`${context.namespace.name}.${className}\` is constructed.`,
        { links: context.docLinks },
    );

const constructorPropsRef = (context: ModuleContext, className: string): string =>
    context.qualify(context.namespace.name, `${className}ConstructorProps`);

const renderConstructorPropsInterface = (context: ModuleContext, klass: GirClass, className: string): string => {
    const parentRef = parentCompanionRef(context, klass, "ConstructorProps");
    const extendsClause = parentRef === undefined ? "" : ` extends ${parentRef}`;

    const required = requiredConstructPropNames(context.library, klass, context.namespace.name);
    const lines = collectConstructableProps(context, klass).map((property) => {
        if (!isEmittableProperty(context.library, property)) {
            return `${toCamelIdentifier(property.name)}?: never;`;
        }

        const isRequired = required.has(toCamelIdentifier(property.name));
        const name = `${toCamelIdentifier(property.name)}${isRequired ? "" : "?"}`;
        const type = renderParameterTsType(context, property.type, {
            isNullable: isNullableConstructorProp(context, klass, property, required),
            isValueWidened: false,
            isClosureWidened: true,
            canAcceptReadonlyArrays: context.library.future.v3WiderPropTypes,
            canAcceptTypedArrayViews: property.transferOwnership === "none",
        });

        return `${getDoc(context.docLinks, property)}${name}: ${type}${isRequired ? "" : " | undefined"};`;
    });

    const code = renderBracedOrEmpty(`export interface ${className}ConstructorProps${extendsClause}`, lines.join("\n"));

    return `${renderConstructorPropsDoc(context, className, "properties")}${code}`;
};

const isFundamentalClass = (
    context: ModuleContext,
    klass: GirClass,
    namespaceName: string = context.namespace.name,
): boolean => {
    for (const { klass: ancestor } of ancestorChain(context.library, klass, namespaceName)) {
        if (ancestor.fundamental) {
            return true;
        }
    }

    return false;
};

const isSelfReturning = (context: ModuleContext, klass: GirClass, callable: GirFunction): boolean => {
    const ref = callable.returnValue.type;
    const name = ref === undefined ? undefined : context.library.nameFor(ref);

    return name?.namespaceName === context.namespace.name && name.typeName === klass.name;
};

/** The call that creates an instance of the class: a function returning one, or a promise of one. */
const constructionHint = (context: ModuleContext, klass: GirClass, callables: Callables): string | undefined => {
    const siblings = [...callables.constructors, ...callables.functions];
    const finishFunctionFor = new Map(
        siblings.map((callable) => [callable, matchStaticFinishFunction(context, callable, siblings)]),
    );
    const finishFunctions = new Set(finishFunctionFor.values());
    const candidates = staticMembers(context, callables).filter(
        ({ callable }) =>
            !finishFunctions.has(callable) &&
            isSelfReturning(context, klass, finishFunctionFor.get(callable) ?? callable),
    );

    const candidate =
        candidates.find(({ name }) => name === "newFull") ??
        candidates.find(({ name }) => name === "new") ??
        candidates.find(({ callable }) => finishFunctionFor.get(callable) !== undefined) ??
        candidates[0];

    if (candidate === undefined) {
        return undefined;
    }

    const args = inputParameters(context.library, candidate.callable)
        .filter(({ parameter }) => !isAsyncReadyCallback(context, parameter))
        .map(({ parameter, index }) => parameterIdentifier(parameter, index));

    return `${candidate.name}(${args.join(", ")})`;
};

const SINGLETON_ACTIONS: Set<string> = new Set(["Gtk.ActivateAction", "Gtk.MnemonicAction", "Gtk.NothingAction"]);

const INITIALIZATION_INTERFACES: Set<string> = new Set(["AsyncInitable", "Initable"]);
const FACTORY_INITIALIZED_CLASSES: Set<string> = new Set([
    "Atspi.EventListener",
    "Atspi.Relation",
    "Flatpak.TransactionOperation",
    "Gck.Enumerator",
    "Gdk.DmabufTexture",
    "Gdk.GLTexture",
    "Gdk.MemoryTexture",
    "GdkPixbuf.PixbufSimpleAnimIter",
    "GdkWayland.WaylandMonitor",
    "GdkWayland.WaylandSeat",
    "GdkWayland.WaylandSurface",
    "GdkX11.X11DeviceManagerXI2",
    "GdkX11.X11Display",
    "GdkX11.X11Screen",
    "GdkX11.X11Surface",
    "Gio.DBusMenuModel",
    "Gio.InetAddress",
    "Gio.NativeSocketAddress",
    "Gly.EncodedImage",
    "Gly.Frame",
    "Gly.Image",
    "GstGL.GLUpload",
    "GstVulkan.VulkanFullScreenQuad",
    "Gtk.CallbackAction",
    "Gtk.PrintContext",
    "Gtk.StackPage",
    "GUPnP.Service",
    "Manette.Device",
    "NM.AccessPoint",
    "NM.ActiveConnection",
    "NM.Checkpoint",
    "NM.RemoteConnection",
    "NM.WifiP2PPeer",
    "NM.WimaxNsp",
    "Pango.Layout",
    "PangoXft.Renderer",
    "Poppler.Annot",
    "Poppler.FormField",
    "Poppler.Layer",
    "Poppler.Page",
    "Poppler.StructureElement",
    "WebKit.AuthenticationRequest",
    "WebKit.BackForwardList",
    "WebKit.BackForwardListItem",
    "WebKit.CookieManager",
    "WebKit.DeviceInfoPermissionRequest",
    "WebKit.FileChooserRequest",
    "WebKit.FormSubmissionRequest",
    "WebKit.GeolocationManager",
    "WebKit.GeolocationPermissionRequest",
    "WebKit.MediaKeySystemPermissionRequest",
    "WebKit.Notification",
    "WebKit.NotificationPermissionRequest",
    "WebKit.ResponsePolicyDecision",
    "WebKit.URISchemeRequest",
    "WebKit.UserMediaPermissionRequest",
    "WebKit.WebInspector",
    "WebKitWebProcessExtension.Frame",
    "WebKitWebProcessExtension.WebPage",
    "Wp.ImplNode",
    "Xdp.Session",
]);
const SUBCLASS_ONLY_CLASSES: Set<string> = new Set([
    "GdkPixbuf.PixbufAnimation",
    "Gio.FileEnumerator",
    "Gio.FileIOStream",
    "Gio.FileInputStream",
    "Gio.FileOutputStream",
    "WebKit.WebViewBase",
]);

const isSubclassOnly = (klass: GirClass, namespaceName: string): boolean =>
    SUBCLASS_ONLY_CLASSES.has(`${namespaceName}.${klass.name}`);

/** Whether only a factory function creates working instances of the class, so `new` on it and its subclasses throws. */
const isFactoryInitialized = (context: ModuleContext, klass: GirClass, namespaceName: string): boolean =>
    ancestorChain(context.library, klass, namespaceName).some((ancestor) =>
        FACTORY_INITIALIZED_CLASSES.has(`${ancestor.namespaceName}.${ancestor.klass.name}`),
    );

/** Whether the class's instances need the initialization of `Gio.Initable` or `Gio.AsyncInitable` after construction. */
const isInitable = (context: ModuleContext, klass: GirClass, namespaceName: string): boolean =>
    ancestorChain(context.library, klass, namespaceName).some((ancestor) =>
        resolveInterfaces(context.library, ancestor.namespaceName, ancestor.klass.implements).some(
            (entry) => entry.namespaceName === "Gio" && INITIALIZATION_INTERFACES.has(entry.klass.name),
        ),
    );

/** Whether a factory function has to create the class's instances, so `new` on the class throws. */
const requiresFactoryInitialization = (
    context: ModuleContext,
    klass: GirClass,
    namespaceName: string = context.namespace.name,
): boolean => isFactoryInitialized(context, klass, namespaceName) || isInitable(context, klass, namespaceName);

const isAbstractClass = (
    context: ModuleContext,
    klass: GirClass,
    namespaceName: string = context.namespace.name,
): boolean =>
    klass.isAbstract ||
    isSubclassOnly(klass, namespaceName) ||
    isFundamentalClass(context, klass, namespaceName) ||
    requiresFactoryInitialization(context, klass, namespaceName);

const FACTORY_REASON = "it must be initialized by a factory";
const SUBCLASS_REASON = "only its subclasses can be constructed";
const INITABLE_SUBCLASS_NOTE =
    " An object of a subclass passed to `registerClass` needs a call to its `init` or `initAsync` method before you " +
    "use it. Until it succeeds, the library's methods and most reads of its properties throw an `Error`.";

/** The message of the error `new` on the class throws, which names the factory to call instead when it has one. */
const constructionMessage = (context: ModuleContext, spec: ClassConstructorSpec, reason: string): string => {
    const qualified = `${context.namespace.name}.${spec.className}`;
    const hint = constructionHint(context, spec.klass, spec.callables);
    const refusal = `Cannot construct ${qualified} with new: ${reason}`;

    return hint === undefined ? `${refusal}.` : `${refusal}; use ${qualified}.${hint} instead.`;
};

const renderFactoryGuard = (context: ModuleContext, spec: ClassConstructorSpec): string => {
    const message = constructionMessage(context, spec, FACTORY_REASON);
    const doc = renderRejectingConstructorDoc(context, spec.className, message);
    const rejection = `throw new globalThis.Error(${sourceStringLiteral(message)});`;

    if (!spec.hasParent) {
        return `${doc}${renderBlock("constructor()", rejection)}`;
    }

    // TypeScript requires a super call in a derived constructor, and rejects one after an unconditional throw as
    // unreachable. new.target is always set in a constructor, so the guard still throws before the parent runs.
    return `${doc}${renderBlock("constructor()", `${renderBlock("if (new.target)", rejection)}\nsuper();`)}`;
};

/** Whether `new` throws for the class itself, while its subclasses can be constructed. */
const rejectsOnlyItself = (context: ModuleContext, klass: GirClass): boolean =>
    isSubclassOnly(klass, context.namespace.name) || isInitable(context, klass, context.namespace.name);

/** A constructor taking the class's `props` that throws for the class itself and constructs its subclasses. */
const renderSubclassConstructor = (context: ModuleContext, spec: ClassConstructorSpec, header: string): string => {
    const { klass, className } = spec;
    const isConstructedByFactory = !klass.isAbstract && !isSubclassOnly(klass, context.namespace.name);
    const message = constructionMessage(context, spec, isConstructedByFactory ? FACTORY_REASON : SUBCLASS_REASON);
    const note = isInitable(context, klass, context.namespace.name) ? INITABLE_SUBCLASS_NOTE : "";
    const guard = renderBlock(
        `if (new.target === ${privateName(className)})`,
        `throw new globalThis.Error(${sourceStringLiteral(message)});`,
    );

    const doc = renderRejectingConstructorDoc(context, className, `${message}${note}`);

    return `${doc}${renderBlock(header, `${guard}\nsuper(props);`)}`;
};

/**
 * The JSDoc of the construct signature a class's exported constant declares: the props constructor's, which a class
 * without constructable props inherits, or the shared instance a singleton's `new` returns. An abstract class has none.
 */
const renderClassConstructorDoc = (context: ModuleContext, klass: GirClass, className: string): string | undefined => {
    if (isAbstractClass(context, klass)) {
        return undefined;
    }

    if (!SINGLETON_ACTIONS.has(`${context.namespace.name}.${klass.name}`)) {
        const required = requiredConstructPropNames(context.library, klass, context.namespace.name);

        return renderPropsConstructorDoc(context, className, "properties", required, alternativeProps(context, klass));
    }

    const qualified = `${context.namespace.name}.${className}`;
    const summary = `\`new ${qualified}()\` returns the shared instance, as \`${qualified}.get()\` does.`;

    return renderJsDoc(undefined, summary, { links: context.docLinks });
};

const renderClassConstructor = (context: ModuleContext, spec: ClassConstructorSpec): string | undefined => {
    const { klass, className, hasParent } = spec;

    if (isFundamentalClass(context, klass)) {
        return undefined;
    }

    if (isFactoryInitialized(context, klass, context.namespace.name)) {
        return renderFactoryGuard(context, spec);
    }

    if (SINGLETON_ACTIONS.has(`${context.namespace.name}.${klass.name}`)) {
        context.addRuntimeInternalImport("registerConstructFactory");
        const target = privateName(className);
        context.collectRegistration(`registerConstructFactory(${target}, ${target}.get);`);

        return undefined;
    }

    if (!hasParent) {
        return renderRootConstructor(context, className);
    }

    const props = collectConstructableProps(context, klass);

    if (props.length === 0 && !rejectsOnlyItself(context, klass)) {
        return undefined;
    }

    return renderTranslatingConstructor(context, props, spec);
};

const renderRootConstructor = (context: ModuleContext, className: string): string => {
    context.addRuntimeTypeImport("AnyClass");
    context.addRuntimeImport("getClassType");
    context.addRuntimeInternalImport("newObjectWithProperties");
    const body = "return newObjectWithProperties(getClassType(this.constructor as AnyClass), props, this);";
    const doc = renderPropsConstructorDoc(context, className, "properties");

    return `${doc}${renderBlock("constructor(props: object = {})", body)}`;
};

/**
 * The flags a construct binding ends with: whether a write of the property refuses `null`, whether its constructor prop
 * does, and, when the constructor requires the property or one of its `alternatives`, the canonical names of the
 * properties it requires one of. The runtime throws for such a `null`, or for all of those properties missing, before
 * the library sees it. A property that cannot hold `null` refuses none.
 */
const renderBindingFlags = (
    context: ModuleContext,
    klass: GirClass,
    property: GirProperty,
    required: ReadonlySet<string>,
    alternatives: GirProperty[][],
): string => {
    const holdsNull = !isScalarRef(context.library, property.type);
    const refusals = [
        holdsNull && !isNullablePropertyWrite(context, property),
        holdsNull && !isNullableConstructorProp(context, klass, property, required),
    ];
    const group = required.has(toCamelIdentifier(property.name))
        ? [property]
        : alternatives.find((members) => members.some((member) => member.name === property.name));
    const flags =
        group === undefined
            ? refusals.slice(0, refusals.lastIndexOf(true) + 1).map(String)
            : [...refusals.map(String), `[${group.map((member) => sourceStringLiteral(member.name)).join(", ")}]`];

    return flags.map((flag) => `, ${flag}`).join("");
};

/** The intersection that makes a constructor's `props` give one property of each set of `alternatives`, not `null`. */
const renderAlternativesType = (context: ModuleContext, alternatives: GirProperty[][]): string =>
    alternatives
        .map((group) => {
            const members = group.map((property) => {
                const type = renderParameterTsType(context, property.type, {
                    isNullable: false,
                    isValueWidened: false,
                    isClosureWidened: true,
                    canAcceptReadonlyArrays: context.library.future.v3WiderPropTypes,
                    canAcceptTypedArrayViews: property.transferOwnership === "none",
                });

                return `{ ${toCamelIdentifier(property.name)}: ${type} }`;
            });

            return ` & (${members.join(" | ")})`;
        })
        .join("");

const renderConstructBindings = (
    context: ModuleContext,
    klass: GirClass,
    props: GirProperty[],
    required: ReadonlySet<string>,
    alternatives: GirProperty[][],
): string => {
    const entries = props.map((property) => {
        const descriptor = renderDescriptor(context, property.type, property.transferOwnership);
        const key = sourceStringLiteral(toCamelIdentifier(property.name));
        const flags = renderBindingFlags(context, klass, property, required, alternatives);

        return `${key}: [${sourceStringLiteral(property.name)}, ${descriptor}${flags}],`;
    });

    return renderBraced(entries.join("\n"));
};

const renderTranslatingConstructor = (
    context: ModuleContext,
    props: GirProperty[],
    spec: ClassConstructorSpec,
): string => {
    const { klass, className } = spec;
    const required = requiredConstructPropNames(context.library, klass, context.namespace.name);
    const alternatives = alternativeProps(context, klass);
    const defaultProps = required.size === 0 && alternatives.length === 0 ? " = {}" : "";
    const admitted = props.filter((property) => isEmittableProperty(context.library, property));

    if (admitted.length > 0) {
        context.addRuntimeInternalImport("t");
        context.addRuntimeInternalImport("registerConstructProperties");
        const bindings = renderConstructBindings(context, klass, admitted, required, alternatives);
        const target = privateName(className);
        context.collectRegistration(`registerConstructProperties(${target}, ${bindings});`);
    }

    const propsType = `${constructorPropsRef(context, className)}${renderAlternativesType(context, alternatives)}`;
    const header = `constructor(props: ${propsType}${defaultProps})`;

    if (rejectsOnlyItself(context, klass)) {
        return renderSubclassConstructor(context, spec, header);
    }

    const doc = renderPropsConstructorDoc(context, className, "properties", required, alternatives);

    return `${doc}${renderBlock(header, "super(props);")}`;
};

export {
    constructorPropsRef,
    isAbstractClass,
    isFundamentalClass,
    isSubclassOnly,
    renderConstructorPropsDoc,
    renderConstructorPropsInterface,
    renderClassConstructor,
    renderClassConstructorDoc,
    renderPropsConstructorDoc,
    requiresFactoryInitialization,
};
