import {
    getObjectProperty,
    type ReadableProperties,
    type UndeclaredName,
    type WritableProperties,
} from "@gtkx/runtime/internal";
import type * as GObject from "@gtkx/gi/gobject";
import { kebabCase } from "@gtkx/utils";
import { getPropertyName } from "../reconciler/metadata.js";
import { useObjectValue } from "./use-object-value.js";

/** Every property `T` declares that is also readable off the instance, in camelCase. */
type PropertyName<T extends Pick<GObject.Object, "__properties__" | "__type__">> = Extract<
    keyof NoInfer<ReadableProperties<T>>,
    string
>;

/** Every property `T` declares that is also writable on the instance, in camelCase. */
type WritablePropertyName<T extends Pick<GObject.Object, "__properties__" | "__type__">> = Extract<
    keyof NoInfer<WritableProperties<T>>,
    string
>;

/**
 * Subscribes to a property no generated type declares, named with `GObject.undeclared`, such as the `volume` of
 * GStreamer's `playbin`, and returns its current value, re-rendering when the property changes. The value is typed
 * `unknown` and converted as `GObject.getProperty` converts it. Pass the instance itself; a mutable ref object is not
 * a subscription target.
 *
 * @param propertyName The GLib or camelCase name of a readable property on the object, marked with
 * `GObject.undeclared`.
 * @returns The current value, or `undefined` while the object is null.
 */
function useProperty(
    object: Pick<GObject.Object, "__properties__" | "__type__"> | null | undefined,
    propertyName: UndeclaredName,
): unknown;
/**
 * Subscribes to a GObject property and returns its current value, re-rendering when the property changes. Pass the
 * instance itself, such as state set from a callback ref; a mutable ref object is not a subscription target. On a
 * registered class, it takes the same property names and value types as the typed `GObject.getProperty`.
 *
 * @param propertyName The camelCase name of a readable property on the object.
 * @returns The current value.
 */
function useProperty<T extends Pick<GObject.Object, "__properties__" | "__type__">, P extends PropertyName<T>>(
    object: T,
    propertyName: P,
): ReadableProperties<T>[P];
/**
 * Subscribes to a GObject property of an object that may be null and returns its current value, re-rendering when the
 * property changes. Pass the instance itself, such as state set from a callback ref; a mutable ref object is not a
 * subscription target. On a registered class, it takes the same property names and value types as the typed
 * `GObject.getProperty`.
 *
 * @param propertyName The camelCase name of a readable property on the object.
 * @returns The current value, or `undefined` while the object is null.
 */
function useProperty<T extends Pick<GObject.Object, "__properties__" | "__type__">, P extends PropertyName<T>>(
    object: T | null | undefined,
    propertyName: P,
): ReadableProperties<T>[P] | undefined;
function useProperty<T extends Pick<GObject.Object, "__properties__" | "__type__">, P extends PropertyName<T>>(
    object: T | null | undefined,
    propertyName: P | UndeclaredName,
): unknown {
    const resolved = object ?? null;
    const name = (resolved === null ? undefined : getPropertyName(resolved, propertyName)) ?? kebabCase(propertyName);

    return useObjectValue(object, `notify::${name}`, (obj) =>
        obj === null ? undefined : getObjectProperty(obj, propertyName),
    );
}

export { useProperty, type WritablePropertyName };
