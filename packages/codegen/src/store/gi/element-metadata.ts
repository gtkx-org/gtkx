import { sourceStringLiteral, toCamelIdentifier } from "@gtkx/utils";
import type { GirClass } from "../../gir/class.js";
import type { Library } from "../../gir/library.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import { isEmittableProperty } from "../../analysis/property-admission.js";
import { isEmittableSignal } from "../../analysis/signal-admission.js";
import { type GirProperty, isConstructableProperty } from "../../gir/property.js";
import { getGlibName, implementedInterfaces, signalHandlerName } from "../jsx/intrinsic-elements.js";
import { isNullableProperty, isNullablePropertyWrite } from "./property-accessor.js";

const READABLE = 1;
const WRITABLE = 2;
const CONSTRUCT = 4;
const CONSTRUCT_ONLY = 8;

const appendElementMetadata = (context: ModuleContext, klass: GirClass): void => {
    const glibName = getGlibName(klass);
    if (glibName === undefined) {
        return;
    }
    const sources = [
        klass,
        ...implementedInterfaces(klass, context.namespace, context.library).map((entry) => entry.klass),
    ];
    const signals = renderSignalsObject(collectSignals(context.library, sources));
    const properties = renderPropertiesObject(collectProperties(context.library, sources));
    context.addRuntimeInternalImport("registerElementMetadata");
    context.collectRegistration(
        `registerElementMetadata(${sourceStringLiteral(glibName)}, ${signals}, ${properties});`,
    );
};

const collectSignalsFromSource = (
    library: Library,
    source: GirClass,
    seen: Set<string>,
    signals: [string, string][],
): void => {
    for (const signal of source.signals) {
        const handlerName = signalHandlerName(signal.name);

        if (seen.has(handlerName)) {
            continue;
        }

        seen.add(handlerName);

        if (isEmittableSignal(library, signal)) {
            signals.push([handlerName, signal.name] as const);
        }
    }
};

const collectSignals = (library: Library, sources: GirClass[]): [string, string][] => {
    const seen: Set<string> = new Set();
    const signals: [string, string][] = [];

    for (const source of sources) {
        collectSignalsFromSource(library, source, seen, signals);
    }

    return signals;
};

const propertyFlags = (property: GirProperty): number => {
    const construct = isConstructableProperty(property) && !property.constructOnly ? CONSTRUCT : 0;
    const constructOnly = property.constructOnly ? CONSTRUCT_ONLY : 0;

    return (property.readable ? READABLE : 0) | (property.writable ? WRITABLE : 0) | construct | constructOnly;
};

const propertyType = (library: Library, property: GirProperty): GirType | undefined =>
    property.type === undefined ? undefined : library.typeFor(property.type);

const isStringProperty = (library: Library, property: GirProperty): boolean => {
    const resolved = propertyType(library, property);

    return resolved?.kind === "primitive" && resolved.category === "string";
};

/**
 * Object properties, keyed `GLibTypeName:property`, that a class fills with an object of its own although GIR annotates
 * their getter nullable, because not every class fills them: a widget class can declare a layout manager type its
 * instances build, and a combo box builds a cell view as its child.
 */
const CLASS_FILLED_PROPERTIES: ReadonlySet<string> = new Set(["GtkWidget:layout-manager", "GtkComboBox:child"]);

/**
 * Whether `klass` fills `property` with an object of its own: an object property whose getter never returns null, or
 * one listed in {@link CLASS_FILLED_PROPERTIES}.
 */
const isFilledByClass = (library: Library, klass: GirClass, property: GirProperty): boolean => {
    const kind = propertyType(library, property)?.kind;
    const getter = klass.methods.find((method) => method.name === property.getter);

    return (
        CLASS_FILLED_PROPERTIES.has(`${String(getGlibName(klass))}:${property.name}`) ||
        ((kind === "class" || kind === "interface") && getter !== undefined && !getter.returnValue.nullable)
    );
};

/** Whether `property` never holds null: its type holds null but its write refuses it, or its class fills it. */
const isNeverNull = (library: Library, klass: GirClass, property: GirProperty): boolean => {
    const context = { library };
    const refusesNull =
        (isStringProperty(library, property) || isNullableProperty(context, property)) &&
        !isNullablePropertyWrite(context, property);

    return property.writable && !property.constructOnly && (refusesNull || isFilledByClass(library, klass, property));
};

/**
 * Whether an element keeps the value of `property` when its prop is removed, because the property never holds its `null`
 * default. GIR leaves out the default of an object or boxed property, which is always `null`, and that of a string
 * property whose default is empty.
 */
const isKeptWhenRemoved = (library: Library, klass: GirClass, property: GirProperty): boolean =>
    (property.defaultValue === "NULL" ||
        (property.defaultValue === undefined && !isStringProperty(library, property))) &&
    isNeverNull(library, klass, property);

const propertyEntryLiteral = (library: Library, klass: GirClass, property: GirProperty): string => {
    const head = `${sourceStringLiteral(property.name)},${String(propertyFlags(property))}`;

    return isNeverNull(library, klass, property) ? `[${head},true]` : `[${head}]`;
};

const collectPropertiesFromSource = (
    library: Library,
    source: GirClass,
    seen: Set<string>,
    entries: [string, string][],
): void => {
    for (const property of source.properties) {
        const jsName = toCamelIdentifier(property.name);

        if (seen.has(jsName)) {
            continue;
        }

        seen.add(jsName);

        if (isEmittableProperty(library, property)) {
            entries.push([jsName, propertyEntryLiteral(library, source, property)]);
        }
    }
};

const collectProperties = (library: Library, sources: GirClass[]): [string, string][] => {
    const seen: Set<string> = new Set();
    const entries: [string, string][] = [];

    for (const source of sources) {
        collectPropertiesFromSource(library, source, seen, entries);
    }

    return entries;
};

const renderObjectLiteral = (entries: [string, string][], renderValue: (value: string) => string): string => {
    if (entries.length === 0) {
        return "{}";
    }

    const lines = entries.map(([key, value]) => `        ${sourceStringLiteral(key)}: ${renderValue(value)}`);

    return `{\n${lines.join(",\n")}\n    }`;
};

const renderPropertiesObject = (entries: [string, string][]): string => renderObjectLiteral(entries, (value) => value);

const renderSignalsObject = (entries: [string, string][]): string => renderObjectLiteral(entries, sourceStringLiteral);

export { appendElementMetadata, isKeptWhenRemoved };
