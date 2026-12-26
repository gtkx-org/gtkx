import * as Gio from "@gtkx/gi/gio";
import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { reconciler } from "../reconciler/host-config.js";

/**
 * Commits the state that a method or a property's setter sets before the client gets the reply. GDBus can deliver
 * several calls in one main-loop iteration, and React would otherwise commit only after the last of them.
 */
const commitCalls = <T extends object>(implementation: T): T =>
    new Proxy(Object.create(implementation) as T, {
        get: (_target, name) => {
            const member: unknown = Reflect.get(implementation, name);

            return typeof member === "function"
                ? (...args: unknown[]): unknown =>
                      reconciler.flushSyncFromReconciler(() => Reflect.apply(member, implementation, args) as unknown)
                : member;
        },
        set: (_target, name, value) =>
            reconciler.flushSyncFromReconciler(() => Reflect.set(implementation, name, value)),
    });

/**
 * Exports a D-Bus object for the lifetime of the component, implementing one interface of introspection XML as
 * `Gio.exportDBusObject` does. When `xml` is a string literal, the implementation is typed from it.
 *
 * Clients call the methods and read the properties of the latest committed render, so give each readable property as a
 * value. A commit that changes any of these values emits one `org.freedesktop.DBus.Properties.PropertiesChanged` with
 * the changed ones, compared as D-Bus values, so a new array with equal items is not a change. The signal follows the
 * `org.freedesktop.DBus.Property.EmitsChangedSignal` annotations of the XML: it only identifies a property annotated
 * `invalidates`, and leaves out one annotated `const` or `false`.
 *
 * The state that a method sets before it returns, or before its first `await`, is committed before the client gets the
 * reply and before the next call runs. Give a property that clients can write as a getter and a setter that sets the
 * state behind it.
 *
 * The object is exported when the component mounts, again when the connection, path, XML or interface name changes, and
 * no longer once it unmounts. To emit a signal of the interface, call the connection's `emitSignal()`.
 *
 * @param connection The connection to export on, such as the application's from `getDbusConnection()`, or `null` to
 * export nothing.
 * @param objectPath The object path to export at.
 * @param xml D-Bus introspection XML that declares the interface.
 * @param interfaceName The interface to export.
 * @param implementation The methods and properties of the interface.
 * @throws What `Gio.exportDBusObject` throws, and a `TypeError` when a value does not fit its property's type.
 * @since 2.10
 * @example
 * useDBusObject(connection, "/com/example/Counter", COUNTER_XML, "com.example.Counter", {
 *     Increment(step) {
 *         setValue(value + step);
 *         return value + step;
 *     },
 *     Value: value,
 * });
 */
function useDBusObject<Xml extends string, Name extends Gio.DBusInterfaceName<Xml>>(
    connection: Gio.DBusConnection | null | undefined,
    objectPath: string,
    xml: Xml,
    interfaceName: Name,
    implementation: Gio.DBusImplementation<Xml, Name> | Gio.DBusImplementation<Xml, Name, "v3WiderPropTypes">,
): void {
    const exportedRef = useRef<Gio.DBusExportedObject<Xml, Name> | null>(null);
    const getImplementation = useEffectEvent(() => commitCalls(implementation));

    useLayoutEffect(() => {
        if (connection == null) {
            return;
        }

        const exported = Gio.exportDBusObject(connection, objectPath, xml, interfaceName, getImplementation());
        exportedRef.current = exported;

        return () => {
            exportedRef.current = null;
            exported[Symbol.dispose]();
        };
    }, [connection, objectPath, xml, interfaceName]);

    useLayoutEffect(() => {
        exportedRef.current?.setImplementation(commitCalls(implementation));
    }, [implementation]);
}

export { useDBusObject };
