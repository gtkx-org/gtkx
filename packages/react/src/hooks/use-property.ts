import {
    getObjectProperty,
    type ReadableProperties,
    type UndeclaredName,
    type WritableProperties,
} from "@gtkx/runtime/internal";
import * as Gio from "@gtkx/gi/gio";
import { Variant } from "@gtkx/gi/glib";
import type * as GObject from "@gtkx/gi/gobject";
import { kebabCase } from "@gtkx/utils";
import { useMemo } from "react";
import { getPropertyName } from "../reconciler/metadata.js";
import { useObjectValue } from "./use-object-value.js";

/** The type of every property that can be followed: those `T` declares and, on a D-Bus proxy, those of its interface. */
type FollowedProperties<T> = T extends { __remoteProperties__: infer TRemoteProperties }
    ? ReadableProperties<T> & TRemoteProperties
    : ReadableProperties<T>;

/** Every property `T` declares that is also readable off the instance, in camelCase, and every D-Bus property. */
type PropertyName<T extends Pick<GObject.Object, "__properties__" | "__type__">> = Extract<
    keyof NoInfer<FollowedProperties<T>>,
    string
>;

/** Every property `T` declares that is also writable on the instance, in camelCase. */
type WritablePropertyName<T extends Pick<GObject.Object, "__properties__" | "__type__">> = Extract<
    keyof NoInfer<WritableProperties<T>>,
    string
>;

/** The object, when `name` is a D-Bus property of the interface it is a proxy for. */
const findRemoteOwner = (object: object | null, name: string): Gio.DBusProxy | null =>
    object instanceof Gio.DBusProxy && object.getInterfaceInfo()?.lookupProperty(name) != null ? object : null;

const isSameVariant = (previous: unknown, next: unknown): boolean =>
    Object.is(previous, next) || (previous instanceof Variant && next instanceof Variant && previous.equal(next));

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
 * Since 2.10, it also follows the D-Bus properties of a proxy from `Gio.createDBusProxy`, typed from the interface's
 * XML. The value is the one the proxy caches, or `null` while it caches none, and keeps its identity until the service
 * reports a different one.
 *
 * @param propertyName The camelCase name of a readable property on the object, or the name of a readable D-Bus property
 * as the interface declares it.
 * @returns The current value.
 */
function useProperty<T extends Pick<GObject.Object, "__properties__" | "__type__">, P extends PropertyName<T>>(
    object: T,
    propertyName: P,
): FollowedProperties<T>[P];
/**
 * Subscribes to a GObject property of an object that may be null and returns its current value, re-rendering when the
 * property changes. Pass the instance itself, such as state set from a callback ref; a mutable ref object is not a
 * subscription target. On a registered class, it takes the same property names and value types as the typed
 * `GObject.getProperty`.
 *
 * Since 2.10, it also follows the D-Bus properties of a proxy from `Gio.createDBusProxy`, typed from the interface's
 * XML. The value is the one the proxy caches, or `null` while it caches none, and keeps its identity until the service
 * reports a different one.
 *
 * @param propertyName The camelCase name of a readable property on the object, or the name of a readable D-Bus property
 * as the interface declares it.
 * @returns The current value, or `undefined` while the object is null.
 */
function useProperty<T extends Pick<GObject.Object, "__properties__" | "__type__">, P extends PropertyName<T>>(
    object: T | null | undefined,
    propertyName: P,
): FollowedProperties<T>[P] | undefined;
function useProperty<T extends Pick<GObject.Object, "__properties__" | "__type__">, P extends PropertyName<T>>(
    object: T | null | undefined,
    propertyName: P | UndeclaredName,
): unknown {
    const resolved = object ?? null;
    const name = (resolved === null ? undefined : getPropertyName(resolved, propertyName)) ?? kebabCase(propertyName);
    const proxy = useMemo(() => findRemoteOwner(resolved, propertyName), [resolved, propertyName]);
    const value = useObjectValue<object, unknown>(
        object,
        proxy === null ? `notify::${name}` : "g-properties-changed",
        (obj) => {
            if (proxy !== null) {
                return proxy.getCachedProperty(propertyName);
            }

            return obj === null ? undefined : getObjectProperty(obj, propertyName);
        },
        proxy === null ? Object.is : isSameVariant,
        propertyName,
    );

    return useMemo(() => (proxy !== null && value instanceof Variant ? value.deepUnpack() : value), [proxy, value]);
}

export { useProperty, type WritablePropertyName };
