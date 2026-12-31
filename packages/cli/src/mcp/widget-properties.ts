import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { propertyNotFoundError, type SerializedProperty } from "@gtkx/mcp/internal";
import {
    getInstanceType,
    isReadableProperty,
    TYPE_BOXED,
    TYPE_ENUM,
    TYPE_FLAGS,
    typeIsA,
    typeName,
} from "@gtkx/runtime";
import { type ExternalObject, fromValue, getHandle, getValueType, type Handle } from "@gtkx/runtime/internal";
import { errorMessage, kebabCase } from "@gtkx/utils";
import type { TestingModule } from "./testing-loader.js";
import type { WidgetRegistry } from "./widget-registry.js";

type PropertyRepresentation = Omit<SerializedProperty, "type">;
type NativeProperty = { type: bigint; handle: ExternalObject<Handle> };
type PropertyContext = { registry: WidgetRegistry; testing: TestingModule };

const SCALAR_TYPES: Set<string> = new Set(["string", "number", "boolean"]);

const canonicalName = (name: string): string => kebabCase(name).replaceAll("_", "-");
const widgetTypeName = (widget: Gtk.Accessible): string => typeName(getInstanceType(widget)) ?? widget.constructor.name;
const byName = (left: string, right: string): number => left.localeCompare(right);

const isScalar = (value: unknown): value is string | number | boolean | null =>
    value === null || SCALAR_TYPES.has(typeof value);

function prototypesFor(widget: Gtk.Accessible): object[] {
    const prototypes: object[] = [];
    let prototype = Object.getPrototypeOf(widget) as object | null;

    while (prototype !== null && prototype !== Object.prototype) {
        prototypes.push(prototype);
        prototype = Object.getPrototypeOf(prototype) as object | null;
    }

    return prototypes;
}

function getReadableNames(prototype: object): string[] {
    const descriptors = Object.entries(Object.getOwnPropertyDescriptors(prototype));

    return descriptors.filter(([, descriptor]) => descriptor.get !== undefined).map(([member]) => kebabCase(member));
}

function readablePropertyNames(widget: Gtk.Accessible): string[] {
    const names = prototypesFor(widget).flatMap(getReadableNames);

    return [...new Set(names)].toSorted(byName);
}

const requireReadableProperty = (widget: Gtk.Accessible, property: string): void => {
    if (isReadableProperty(getInstanceType(widget), property)) {
        return;
    }

    throw propertyNotFoundError(widgetTypeName(widget), property, readablePropertyNames(widget));
};

function readNativeProperty(widget: Gtk.Accessible, property: string): NativeProperty {
    const value = new GObject.Value();
    widget.getProperty(property, value);
    const handle = getHandle(value);

    return { type: getValueType(handle), handle };
}

function describeObjectValue(value: unknown, registry: WidgetRegistry): PropertyRepresentation {
    if (typeof value !== "object" || value === null) {
        return { value: String(value) };
    }

    const name = typeName(getInstanceType(value)) ?? value.constructor.name;

    if (!(value instanceof Gtk.Widget)) {
        return { value: name };
    }

    registry.register(value);

    return { value: name, widgetId: registry.getOrCreateId(value) };
}

const hasStringForm = (value: unknown): value is { toString: () => string } =>
    typeof value === "object" && value !== null && value.toString !== Object.prototype.toString;

function representBoxedValue(value: unknown, registry: WidgetRegistry): PropertyRepresentation {
    if (hasStringForm(value)) {
        return { value: value.toString() };
    }

    return { ...representValue(value, registry), note: "boxed value without a string form" };
}

function representValue(value: unknown, registry: WidgetRegistry): PropertyRepresentation {
    if (isScalar(value)) {
        return { value };
    }

    if (typeof value === "bigint") {
        return { value: value.toString() };
    }

    if (Array.isArray(value)) {
        return { value: value.map(String) };
    }

    return describeObjectValue(value, registry);
}

function representNativeProperty(native: NativeProperty, registry: WidgetRegistry): PropertyRepresentation {
    if (typeIsA(native.type, TYPE_ENUM)) {
        return { value: GObject.enumToString(native.type, Number(fromValue(native.handle))) };
    }

    if (typeIsA(native.type, TYPE_FLAGS)) {
        return { value: GObject.flagsToString(native.type, Number(fromValue(native.handle))) };
    }

    if (typeIsA(native.type, TYPE_BOXED)) {
        return representBoxedValue(fromValue(native.handle), registry);
    }

    return representValue(fromValue(native.handle), registry);
}

function serializeProperty(widget: Gtk.Accessible, property: string, ctx: PropertyContext): SerializedProperty {
    const native = readNativeProperty(widget, property);
    const type = typeName(native.type) ?? String(native.type);

    if (property === "text" && widget instanceof Gtk.Editable) {
        return { type, value: ctx.testing.readMaskedText(widget) };
    }

    try {
        return { type, ...representNativeProperty(native, ctx.registry) };
    } catch (error) {
        return { type, value: null, note: `cannot be represented over MCP: ${errorMessage(error)}` };
    }
}

function readWidgetProperties(
    widget: Gtk.Accessible,
    properties: string[],
    ctx: PropertyContext,
): Record<string, SerializedProperty> {
    const values: Record<string, SerializedProperty> = {};

    for (const name of properties) {
        const property = canonicalName(name);
        requireReadableProperty(widget, property);
        values[property] = serializeProperty(widget, property, ctx);
    }

    return values;
}

export { readWidgetProperties };
