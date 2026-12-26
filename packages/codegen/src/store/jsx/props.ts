import { type ControlledProp, defaultPropName, WIDGET_SHOWING_PROPS } from "@gtkx/config/elements";
import { toCamelIdentifier, upperFirst } from "@gtkx/utils";
import type { GirClass } from "../../gir/class.js";
import type { Library } from "../../gir/library.js";
import type { GirNamespace } from "../../gir/namespace.js";
import type { GirCallable } from "../../gir/parameter.js";
import type { TypeId } from "../../gir/type-id.js";
import type { GirType } from "../../gir/type.js";
import type { DocLinks } from "../../writer/gtk-doc.js";
import { requiredConstructPropNames } from "../../analysis/construct-properties.js";
import { forEachAncestor } from "../../analysis/inheritance.js";
import {
    renderHandlerResultType,
    renderSignalHandlerParameters,
    signalHandlerCallable,
} from "../../analysis/param-structure.js";
import { isEmittableProperty } from "../../analysis/property-admission.js";
import { isEmittableSignal } from "../../analysis/signal-admission.js";
import {
    isNativeInstanceType,
    recordTypeTarget,
    renderBaseType,
    renderReadonlyView,
    type TsTypeTarget,
} from "../../analysis/ts-type.js";
import { ancestorChain } from "../../gir/ancestry.js";
import { type GirProperty, isConstructableProperty } from "../../gir/property.js";
import { renderJsDoc } from "../../writer/doc.js";
import { elementDocLinksFor } from "../gi/doc-links.js";
import { annotationSpec, notifySpec, propNoteFor, selfHandlerSpec } from "../gi/doc-spec.js";
import { isKeptWhenRemoved } from "../gi/element-metadata.js";
import { isClosureTypeName } from "../gi/param-marshal.js";
import { isNullablePropertyRead, isNullablePropertyWrite } from "../gi/property-accessor.js";
import { isReadonlySignalArgument } from "../gi/signal.js";
import { isDocumentedProp } from "./element-prop-imports.js";
import { isLazyElement } from "./element-prop-types.js";
import { buildGirIndex, getChain, type GirIndex, type GirTypeEntry } from "./gir-index.js";
import { getGlibName, giNamespaceAlias, isIntrinsicElementClass, signalHandlerName } from "./intrinsic-elements.js";
import { isOmittedProp } from "./omitted-props.js";

type IntrinsicElementPropsEntries = {
    propLines: string[];
    imports: Map<string, string>;
    objectPropNames: string[];
};

type IntrinsicElementScope = {
    library: Library;
    klass: GirClass;
    namespace: GirNamespace;
};

/** The class or interface that declares a property, with its namespace. */
type DeclaringType = {
    klass: GirClass;
    namespace: GirNamespace;
};

type IntrinsicElementPropsOptions = IntrinsicElementScope & {
    isIntrinsicElementAncestor?: (candidate: GirClass) => boolean;
};

type PropTypeRenderContext = {
    library: Library;
    imports: Map<string, string>;
};

type SignalRenderOptions = {
    types: PropTypeRenderContext;
    signal: GirCallable;
    selfType: string;
};

type ReactPropTypeOptions = {
    isNullable?: boolean;
    isReadonly?: boolean;
    isInput?: boolean;
    canAcceptTypedArrayViews?: boolean;
};

type PropEntryCollector = {
    propLines: string[];
    imports: Map<string, string>;
    objectPropNames: string[];
    acceptProperty: (property: GirProperty, declaring: DeclaringType) => void;
    acceptSignal: (signal: GirCallable) => void;
    acceptDefaultProp: (property: GirProperty, jsName: string) => void;
};

type PropCollectorState = {
    owner: IntrinsicElementScope;
    types: PropTypeRenderContext;
    propLines: string[];
    objectPropNames: string[];
    seen: Set<string>;
    requiredProps: Set<string>;
};

type InterfacePropsOptions = {
    library: Library;
    iface: GirClass;
    namespace: GirNamespace;
};

type IntrinsicElementMemberWalk = IntrinsicElementScope & {
    isIntrinsicElementAncestor: (candidate: GirClass) => boolean;
    acceptProperty: (property: GirProperty, declaring: DeclaringType) => void;
    acceptSignal: (signal: GirCallable) => void;
};

const notifyDoc = (property: GirProperty, jsName: string, links: DocLinks): string => {
    const note = `Called with the new value when \`${jsName}\` changes.`;
    const doc = property.doc;
    const text = doc === undefined || doc.length === 0 ? note : `${note}\n\n${doc}`;

    return renderJsDoc(text, undefined, notifySpec(links, property));
};

const controlledPropNames: Map<string, Set<string>> = new Map();

/** Records the controlled props, keyed by GLib type name, that {@link isControlledProp} reads. */
const setControlledProps = (table: Record<string, Record<string, ControlledProp>>): void => {
    controlledPropNames.clear();

    for (const [glibName, props] of Object.entries(table)) {
        controlledPropNames.set(glibName, new Set(Object.keys(props)));
    }
};

/** Whether the type whose chain is `classes` emits `signal`, which may carry a detail such as `notify::value`. */
const hasSignal = (classes: GirClass[], signal: string): boolean => {
    const [name = "", detail] = signal.split("::");

    if (name === "notify") {
        return (
            detail === undefined ||
            classes.some(({ properties }) => properties.some((property) => property.name === detail))
        );
    }

    const spelling = name.replaceAll("_", "-");

    return classes.some(({ signals }) => signals.some((candidate) => candidate.name.replaceAll("_", "-") === spelling));
};

const hasProp = (classes: GirClass[], jsName: string): boolean =>
    classes.some(({ properties }) => properties.some((property) => toCamelIdentifier(property.name) === jsName));

/** The classes whose members every object of the type has: its chain and, for an interface, those of what it requires. */
const getMemberChain = (context: GirIndex, entry: GirTypeEntry): GirClass[] => {
    const required = entry.isInterface ? entry.klass.prerequisites : [];

    return [
        ...getChain(context, entry),
        ...required.flatMap((name) => {
            const type = context.library.resolveType(entry.namespace.name, name);

            return type?.kind === "class" || type?.kind === "interface"
                ? getMemberChain(context, {
                      klass: type.value,
                      namespace: type.namespace,
                      isInterface: type.kind === "interface",
                  })
                : [];
        }),
    ];
};

/** The classes of the widget the user edits an object through: the object itself, or the text view showing a buffer. */
const getEditingChain = (context: GirIndex, members: GirClass[]): GirClass[] => {
    const view = context.index.get("GtkTextView");

    return view === undefined || members.some((klass) => getGlibName(klass) === "GtkWidget")
        ? members
        : getChain(context, view);
};

/**
 * Throws unless every entry of `table` is keyed by the name of a type of `library`, names a property that the type
 * declares or inherits and that can be written after construction, and names only signals and props its objects have.
 */
const validateControlledProps = (library: Library, table: Record<string, Record<string, ControlledProp>>): void => {
    const context = buildGirIndex(library);

    for (const [glibName, props] of Object.entries(table)) {
        const entry = context.index.get(glibName);

        if (entry === undefined) {
            throw new Error(`elements.config.${glibName} must name a type of the project's libraries`);
        }

        const properties = getChain(context, entry).flatMap((klass) => klass.properties);
        const members = getMemberChain(context, entry);
        const editing = getEditingChain(context, members);

        for (const [jsName, controlled] of Object.entries(props)) {
            const {
                signal,
                reportedBy = [],
                refusedSignal,
                enabledBy,
                range = [],
                positionIn,
                refusedUnless,
            } = controlled;
            const path = `elements.config.${glibName}.controlledProps.${jsName}`;
            const property = properties.find((candidate) => toCamelIdentifier(candidate.name) === jsName);

            if (property === undefined || !property.writable || property.constructOnly) {
                throw new Error(`${path} must name a property of ${glibName} that can be written after construction`);
            }

            const unknownSignal = [signal, ...reportedBy, refusedSignal].find(
                (name) => name !== undefined && !hasSignal(members, name),
            );

            if (unknownSignal !== undefined) {
                throw new Error(`${path} names '${unknownSignal}', which is not a signal of ${glibName}`);
            }

            const unknownProp = [...range, positionIn, refusedUnless].find(
                (name) => name !== undefined && !hasProp(members, name),
            );

            if (unknownProp !== undefined) {
                throw new Error(`${path} names '${unknownProp}', which is not a prop of ${glibName}`);
            }

            if (enabledBy !== undefined && !hasProp(editing, enabledBy)) {
                throw new Error(`${path}.enabledBy names '${enabledBy}', which the widget that edits it does not have`);
            }
        }
    }
};

/** Whether `jsName` is a controlled prop of the type named `glibName`, which gives it a `default*` prop. */
const isControlledProp = (glibName: string | undefined, jsName: string): boolean =>
    glibName !== undefined && controlledPropNames.get(glibName)?.has(jsName) === true;

/**
 * The properties the controlled-prop table names for `klass` that `klass` inherits instead of declaring, such as a
 * window's `visible`, paired with their prop names. Their `default*` props belong to `klass`.
 */
const inheritedControlledProperties = (
    library: Library,
    klass: GirClass,
    namespace: GirNamespace,
): [GirProperty, string][] => {
    const names = new Set(controlledPropNames.get(getGlibName(klass) ?? ""));
    const inherited: [GirProperty, string][] = [];

    for (const property of klass.properties) {
        names.delete(toCamelIdentifier(property.name));
    }

    forEachAncestor({ library, namespace }, klass, (ancestor) => {
        for (const property of ancestor.klass.properties) {
            const jsName = toCamelIdentifier(property.name);

            if (names.delete(jsName)) {
                inherited.push([property, jsName]);
            }
        }
    });

    return inherited;
};

/** Describes the `default*` prop of the controlled prop `jsName`. */
const defaultPropDoc = (jsName: string): string =>
    `Gives \`${jsName}\` its value when the element is created, once its children and object props are in place, ` +
    "and then leaves it uncontrolled: the user's changes stay, and later changes to this prop are ignored, so give " +
    "the element a new `key` to start over with another value. Works with or without `future.v3ControlledRestore`. " +
    `Pass either this or \`${jsName}\`; \`${jsName}\` wins when both are given, and development builds warn.`;

const renderObjectPropType = (
    state: PropCollectorState,
    declaring: DeclaringType,
    property: GirProperty,
    jsName: string,
    tsType: string,
): string => {
    if (!isReactElementProp(state.owner.library, declaring, property)) {
        return tsType;
    }

    state.objectPropNames.push(jsName);

    return `${tsType} | ReactElement`;
};

/**
 * The types an optional prop takes beside its property's: `undefined` leaves the prop out, and `null` is written to the
 * property, so it is accepted where the property takes `null` when written.
 */
const optionalValueTypes = (library: Library, property: GirProperty): string =>
    isNullablePropertyWrite({ library }, property) ? " | null | undefined" : " | undefined";

const appendPropertyLines = (
    state: PropCollectorState,
    property: GirProperty,
    jsName: string,
    declaring: DeclaringType,
): void => {
    const readType = renderReactPropType(state.types, property.type, {
        isNullable: isNullablePropertyRead(state.types, property),
    });
    const writeType = renderReactPropType(state.types, property.type, {
        isInput: true,
        canAcceptTypedArrayViews: property.transferOwnership === "none",
    });
    const spec = annotationSpec(elementDocLinksFor(state.owner.library, state.owner.namespace), property.annotations);
    const doc = isDocumentedProp(getGlibName(state.owner.klass), jsName)
        ? renderJsDoc(undefined, undefined, spec)
        : renderJsDoc(
              property.doc,
              propNoteFor(
                  getGlibName(declaring.klass),
                  property,
                  isKeptWhenRemoved(state.owner.library, declaring.klass, property),
              ),
              spec,
          );
    const isRequired = state.requiredProps.has(jsName);
    const name = `${jsName}${isRequired ? "" : "?"}`;
    const nullable = isRequired ? "" : optionalValueTypes(state.owner.library, property);

    if (isObjectProp(state.owner.library, property)) {
        const objectType = renderObjectPropType(state, declaring, property, jsName, writeType);
        state.propLines.push(`${doc}${name}: ${objectType}${nullable};`);
    } else if (isConstructableProperty(property)) {
        state.propLines.push(`${doc}${name}: ${writeType}${nullable};`);
    } else if (isParentOwnedProp(state.owner.library, declaring.klass, property)) {
        state.objectPropNames.push(jsName);
        state.propLines.push(`${doc}${name}: ReactElement${nullable};`);
    }

    if (isControlledProp(getGlibName(declaring.klass), jsName)) {
        appendDefaultPropLine(state, property, jsName);
    }

    const handlerType = `((value: ${readType}, self: Self) => void) | null | undefined`;

    state.propLines.push(`${notifyDoc(property, jsName, spec.links)}onNotify${upperFirst(jsName)}?: ${handlerType};`);
};

function appendDefaultPropLine(state: PropCollectorState, property: GirProperty, jsName: string): void {
    const writeType = renderReactPropType(state.types, property.type, {
        isInput: true,
        canAcceptTypedArrayViews: property.transferOwnership === "none",
    });
    const links = elementDocLinksFor(state.owner.library, state.owner.namespace);
    const defaultDoc = renderJsDoc(defaultPropDoc(jsName), undefined, annotationSpec(links, property.annotations));
    state.propLines.push(`${defaultDoc}${defaultPropName(jsName)}?: ${writeType} | undefined;`);
}

const acceptCollectorProperty = (state: PropCollectorState, property: GirProperty, declaring: DeclaringType): void => {
    const jsName = toCamelIdentifier(property.name);

    if (state.seen.has(jsName) || isOmittedProp(getGlibName(state.owner.klass), jsName)) {
        return;
    }

    state.seen.add(jsName);

    if (isEmittableProperty(state.owner.library, property)) {
        appendPropertyLines(state, property, jsName, declaring);
    }
};

const acceptCollectorSignal = (state: PropCollectorState, signal: GirCallable): void => {
    const handlerName = signalHandlerName(signal.name);

    if (state.seen.has(handlerName)) {
        return;
    }

    state.seen.add(handlerName);

    if (!isEmittableSignal(state.owner.library, signal)) {
        return;
    }

    const handler = signalHandlerCallable(state.owner.library, signal);
    const signature = renderSignalHandler({ types: state.types, signal: handler, selfType: "Self" });
    const links = elementDocLinksFor(state.owner.library, state.owner.namespace);
    const doc = renderJsDoc(signal.doc, undefined, selfHandlerSpec(links, state.owner.library, signal));
    state.propLines.push(`${doc}${handlerName}?: (${signature}) | undefined;`);
};

const createPropEntryCollector = (owner: IntrinsicElementScope): PropEntryCollector => {
    const { library } = owner;
    const imports: Map<string, string> = new Map();
    const types: PropTypeRenderContext = { library, imports };

    const state: PropCollectorState = {
        owner,
        types,
        propLines: [],
        objectPropNames: [],
        seen: new Set<string>(),
        requiredProps: requiredConstructPropNames(library, owner.klass, owner.namespace.name),
    };

    return {
        propLines: state.propLines,
        imports,
        objectPropNames: state.objectPropNames,
        acceptProperty: (property, declaring) => {
            acceptCollectorProperty(state, property, declaring);
        },
        acceptSignal: (signal) => {
            acceptCollectorSignal(state, signal);
        },
        acceptDefaultProp: (property, jsName) => {
            appendDefaultPropLine(state, property, jsName);
        },
    };
};

const buildElementPropsEntries = (options: IntrinsicElementPropsOptions): IntrinsicElementPropsEntries => {
    const { library, klass, namespace, isIntrinsicElementAncestor = () => false } = options;
    const collector = createPropEntryCollector({ library, klass, namespace });

    walkIntrinsicElementMembers({
        library,
        klass,
        namespace,
        isIntrinsicElementAncestor,
        acceptProperty: collector.acceptProperty,
        acceptSignal: collector.acceptSignal,
    });

    for (const [property, jsName] of inheritedControlledProperties(library, klass, namespace)) {
        collector.acceptDefaultProp(property, jsName);
    }

    return { propLines: collector.propLines, imports: collector.imports, objectPropNames: collector.objectPropNames };
};

const buildInterfacePropsEntries = (options: InterfacePropsOptions): IntrinsicElementPropsEntries => {
    const { library, iface, namespace } = options;
    const collector = createPropEntryCollector({ library, klass: iface, namespace });

    for (const property of iface.properties) {
        collector.acceptProperty(property, { klass: iface, namespace });
    }

    for (const signal of iface.signals) {
        collector.acceptSignal(signal);
    }

    return { propLines: collector.propLines, imports: collector.imports, objectPropNames: collector.objectPropNames };
};

const walkIntrinsicElementMembers = (walk: IntrinsicElementMemberWalk): void => {
    const { library, klass, namespace, isIntrinsicElementAncestor, acceptProperty, acceptSignal } = walk;

    const visitMembers = (declaring: DeclaringType): void => {
        for (const property of declaring.klass.properties) {
            acceptProperty(property, declaring);
        }

        for (const signal of declaring.klass.signals) {
            acceptSignal(signal);
        }
    };

    const ancestry = { library, namespace };
    visitMembers({ klass, namespace });

    forEachAncestor(
        ancestry,
        klass,
        (ancestor) => {
            visitMembers(ancestor);
        },
        isIntrinsicElementAncestor,
    );
};

const isGObjectType = (library: Library, ref: TypeId | undefined): boolean => {
    if (ref === undefined) {
        return false;
    }

    const resolved = library.typeFor(ref);

    if (resolved?.kind === "interface") {
        return true;
    }

    if (resolved?.kind !== "class") {
        return false;
    }

    return isIntrinsicElementClass(resolved.value, resolved.namespace, library);
};

const isObjectProp = (library: Library, property: GirProperty): boolean => {
    if (!property.writable) {
        return false;
    }

    return isGObjectType(library, property.type);
};

/** Whether only widgets have the type: subclasses of `GtkWidget`, and implementers of an interface that requires it. */
const isWidgetType = (library: Library, type: GirType | undefined): boolean => {
    if (type?.kind === "interface") {
        return type.value.prerequisites.some((name) =>
            isWidgetType(library, library.resolveType(type.namespace.name, name)),
        );
    }

    return (
        type?.kind === "class" &&
        ancestorChain(library, type.value, type.namespace.name).some(
            ({ klass, namespaceName }) => namespaceName === "Gtk" && klass.name === "Widget",
        )
    );
};

/**
 * Whether a property of GTK or libadwaita holds a widget without showing it, so an element passed to it would build a
 * widget that is shown nowhere. Nothing says which properties of other libraries show their widget.
 */
const isWidgetReferenceProp = (library: Library, declaring: DeclaringType, property: GirProperty): boolean =>
    ["Adw", "Gtk"].includes(declaring.namespace.name) &&
    WIDGET_SHOWING_PROPS[getGlibName(declaring.klass) ?? ""]?.includes(toCamelIdentifier(property.name)) !== true &&
    isWidgetType(library, property.type === undefined ? undefined : library.typeFor(property.type));

/**
 * Whether an object prop also takes an element, which builds the object it holds. It takes none for a window or an
 * application, nor for an object of a lazy element's class, such as a tab page, which only a parent container creates.
 * Under `future.v3ExactPropTypes`, neither does a prop that only refers to a widget shown elsewhere.
 */
const isReactElementProp = (library: Library, declaring: DeclaringType, property: GirProperty): boolean => {
    if (
        !isObjectProp(library, property) ||
        (library.future.v3ExactPropTypes && isWidgetReferenceProp(library, declaring, property))
    ) {
        return false;
    }

    const resolved = property.type === undefined ? undefined : library.typeFor(property.type);

    if (resolved?.kind !== "class") {
        return true;
    }

    return !ancestorChain(library, resolved.value, resolved.namespace.name).some(
        ({ klass, namespaceName }) =>
            (namespaceName === "Gtk" && (klass.name === "Window" || klass.name === "Application")) ||
            isLazyElement(getGlibName(klass)),
    );
};

/** Whether a constructor of `klass` takes the value of `property`, as a signal adapter takes the player it watches. */
const isConstructorArgument = (klass: GirClass, property: GirProperty): boolean =>
    klass.constructors.some((constructor) =>
        constructor.parameters.some(
            (parameter) => toCamelIdentifier(parameter.name) === toCamelIdentifier(property.name),
        ),
    );

/**
 * Whether a read-only property holds a non-widget object its owner keeps, which JSX configures through an
 * element of the property's class: its getter returns a non-null object without transferring ownership, and no
 * constructor takes the object from the caller.
 */
const isParentOwnedProp = (library: Library, declaring: GirClass, property: GirProperty): boolean => {
    const getter = declaring.methods.find((method) => method.name === property.getter);
    const resolved = property.type === undefined ? undefined : library.typeFor(property.type);

    return (
        property.readable &&
        !isConstructableProperty(property) &&
        !isConstructorArgument(declaring, property) &&
        getter?.returnValue.nullable === false &&
        getter.returnValue.transferOwnership === "none" &&
        resolved?.kind === "class" &&
        isIntrinsicElementClass(resolved.value, resolved.namespace, library) &&
        !isWidgetType(library, resolved)
    );
};

/** Whether a parent-owned prop of some element holds an object of `klass`, so an element of `klass` configures it. */
const isParentOwnedClass = (library: Library, klass: GirClass): boolean =>
    [...library.namespaces.values()]
        .flatMap(({ classes, interfaces }) => [...classes, ...interfaces])
        .some((declaring) =>
            declaring.properties.some((property) => {
                const resolved = property.type === undefined ? undefined : library.typeFor(property.type);

                return (
                    resolved?.kind === "class" &&
                    resolved.value === klass &&
                    isParentOwnedProp(library, declaring, property)
                );
            }),
        );

/** Props a class redeclares as constructable over a parent-owned prop of one of its ancestors. */
const shadowedParentOwnedProps = (library: Library, klass: GirClass, namespace: GirNamespace): string[] => {
    const inherited = new Set(
        ancestorChain(library, klass, namespace.name)
            .drop(1)
            .flatMap((ancestor) =>
                ancestor.klass.properties
                    .filter((property) => isParentOwnedProp(library, ancestor.klass, property))
                    .map((property) => toCamelIdentifier(property.name)),
            ),
    );

    return klass.properties
        .map((property) => ({ property, jsName: toCamelIdentifier(property.name) }))
        .filter(({ property, jsName }) => isConstructableProperty(property) && inherited.has(jsName))
        .map(({ jsName }) => jsName);
};

const renderSignalHandler = (options: SignalRenderOptions): string => {
    const { types, signal, selfType } = options;

    const params = [
        ...renderSignalHandlerParameters(types.library, signal, (ref, nullable, _transfer, parameter) =>
            renderReactPropType(types, ref, {
                isNullable: nullable,
                isReadonly: types.library.future.v3ExactPropTypes && isReadonlySignalArgument(types, parameter),
            }),
        ),
        `self: ${selfType}`,
    ];

    const result = renderHandlerResultType({
        library: types.library,
        signal,
        renderType: (ref, nullable, transfer) =>
            renderReactPropType(types, ref, {
                isNullable: nullable,
                isInput: true,
                canAcceptTypedArrayViews: transfer === "none",
            }),
        shouldIncludeCallerAllocated: false,
        isOptOut: true,
    });

    return `(${params.join(", ")}) => ${result}`;
};

const reactTarget = (
    context: PropTypeRenderContext,
    isInput: boolean,
    canAcceptTypedArrayViews: boolean,
): TsTypeTarget => {
    const isWidened = isInput && context.library.future.v3WiderPropTypes;
    const target = recordTypeTarget(
        context.library,
        (name) => {
            context.imports.set(name.namespaceName, giNamespaceAlias(name.namespaceName));

            return `${giNamespaceAlias(name.namespaceName)}.${name.typeName}`;
        },
        () => {
            context.imports.set("GObject", giNamespaceAlias("GObject"));
            const gtype = `${giNamespaceAlias("GObject")}.Type`;

            return isWidened
                ? `${gtype} | import("@gtkx/runtime").AnyClass<import("@gtkx/runtime").TypedClass> | import("@gtkx/runtime").TypedEnum`
                : gtype;
        },
        { isInput, canAcceptReadonlyArrays: isWidened, canAcceptTypedArrayViews },
    );

    return {
        ...target,
        renderNamed: (resolved, name) => {
            const qualified = target.renderNamed(resolved, name);

            if (isInput && isClosureTypeName(name)) {
                return `${qualified} | import("@gtkx/runtime").ClosureCallback`;
            }

            return isInput && isNativeInstanceType(context.library, resolved)
                ? `import("@gtkx/runtime").NativeInstance<${qualified}>`
                : qualified;
        },
    };
};

const renderReactPropType = (
    context: PropTypeRenderContext,
    ref: TypeId | undefined,
    options: ReactPropTypeOptions = {},
): string => {
    const { isNullable = false, isReadonly = false, isInput = false, canAcceptTypedArrayViews = true } = options;
    const target = reactTarget(context, isInput, canAcceptTypedArrayViews);
    const renderType = (type: TypeId | undefined): string => renderBaseType(context.library, target, type);
    const base = isReadonly
        ? renderReadonlyView(context.library, ref, 'import("@gtkx/runtime").ReadonlyView', renderType)
        : renderType(ref);

    return isNullable ? `${base} | null` : base;
};

export {
    buildElementPropsEntries,
    buildInterfacePropsEntries,
    defaultPropDoc,
    inheritedControlledProperties,
    isControlledProp,
    isParentOwnedClass,
    isParentOwnedProp,
    isReactElementProp,
    setControlledProps,
    shadowedParentOwnedProps,
    validateControlledProps,
};
