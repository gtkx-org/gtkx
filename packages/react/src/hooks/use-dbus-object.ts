import * as Gio from "@gtkx/gi/gio";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { reconciler } from "../reconciler/host-config.js";
import { useConnection } from "./use-connection.js";
import { useLatestRef } from "./use-latest-ref.js";

type WideImplementation<Xml extends string, Name extends string> = Gio.DBusImplementation<
    Xml,
    Name,
    "v3WiderPropTypes"
>;

/**
 * An implementation whose writable properties may be `{ value, onChange }`. The second part of the union gives a callback
 * inside `value` its type while TypeScript does not know the interface, and is `never` once it does.
 */
type ControlledImplementation<Xml extends string, Name extends string> =
    | (string extends Xml
          ? object
          : {
                [Member in keyof WideImplementation<Xml, Name>]:
                    | WideImplementation<Xml, Name>[Member]
                    | (Member extends keyof Gio.DBusControlledProperties<Xml, Name>
                          ? Gio.DBusControlledProperties<Xml, Name>[Member]
                          : never);
            } & ThisType<Gio.DBusImplementation<Xml, Name, never>>)
    | ([Name] extends [string] ? never : Gio.DBusControlledProperties<Xml, Name>);

type ControlledProperty = { value?: unknown; onChange: (value: unknown) => void };

const isControlled = (member: unknown): member is ControlledProperty =>
    typeof member === "object" && member !== null && "onChange" in member && typeof member.onChange === "function";

const withAccessors = <T extends object>(implementation: T): T => {
    const accessors: PropertyDescriptorMap = {};

    for (const [name, descriptor] of Object.entries<PropertyDescriptor>(
        Object.getOwnPropertyDescriptors(implementation),
    )) {
        const member: unknown = descriptor.value;

        if (isControlled(member)) {
            accessors[name] = {
                get: () => member.value,
                set: (value: unknown) => {
                    member.onChange(value);
                },
            };
        }
    }

    return Object.keys(accessors).length === 0 ? implementation : (Object.create(implementation, accessors) as T);
};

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
 * reply and before the next call runs. Give a property that clients can write as `{ value, onChange }`, like a
 * controlled prop: `onChange` runs with the value a client writes, and the write fails when it throws. A property that
 * clients can only write takes `onChange` alone. A getter and a setter that sets the state behind it work too, but the
 * React Compiler does not compile a component that has them. The form `{ value, onChange }` is new in GTKX 2.15.
 *
 * The object is exported when the component mounts, again when the connection, path, XML or interface name changes, and
 * no longer once it unmounts. It stays exported while a `Suspense` boundary around the component shows its fallback. A
 * hidden `Activity` takes it off the bus until it is shown again.
 *
 * @param connection The connection to export on, such as the application's from `getDbusConnection()`, or `null` to
 * export nothing.
 * @param objectPath The object path to export at.
 * @param xml D-Bus introspection XML that declares the interface.
 * @param interfaceName The interface to export.
 * @param implementation The methods and properties of the interface.
 * @returns An object, the same on every render, whose `emitSignal()` emits a signal of the interface to its clients. It
 * does nothing while the object is not exported, as when `connection` is `null`. Since GTKX 2.15.
 * @throws What `Gio.exportDBusObject` throws, and a `TypeError` when a value does not fit its property's type.
 * @since 2.10
 * @example
 * const counter = useDBusObject(connection, "/com/example/Counter", COUNTER_XML, "com.example.Counter", {
 *     Increment(step) {
 *         setValue(value + step);
 *         return value + step;
 *     },
 *     Value: value,
 *     Limit: { value: limit, onChange: setLimit },
 * });
 *
 * useEffect(() => {
 *     if (value === limit) counter.emitSignal("LimitReached", value);
 * }, [counter, value, limit]);
 */
function useDBusObject<Xml extends string, Name extends Gio.DBusInterfaceName<Xml>>(
    connection: Gio.DBusConnection | null | undefined,
    objectPath: string,
    xml: Xml,
    interfaceName: Name,
    implementation:
        | Gio.DBusImplementation<Xml, Name>
        | WideImplementation<Xml, Name>
        | ControlledImplementation<Xml, Name>,
): Pick<Gio.DBusExportedObject<Xml, Name>, "emitSignal"> {
    const exportedRef = useRef<Gio.DBusExportedObject<Xml, Name> | null>(null);

    const committed = useMemo(
        () => commitCalls(withAccessors(implementation)) as WideImplementation<Xml, Name>,
        [implementation],
    );

    const committedRef = useLatestRef(committed);

    const connect = useCallback(() => {
        if (connection == null) {
            return;
        }

        const exported = Gio.exportDBusObject(connection, objectPath, xml, interfaceName, committedRef.current);
        exportedRef.current = exported;

        return () => {
            exportedRef.current = null;
            exported[Symbol.dispose]();
        };
    }, [connection, objectPath, xml, interfaceName, committedRef]);

    useConnection(connect);

    useLayoutEffect(() => {
        exportedRef.current?.setImplementation(committed);
    }, [connect, committed]);

    const [emitter] = useState<Pick<Gio.DBusExportedObject<Xml, Name>, "emitSignal">>(() => ({
        emitSignal: (name, ...args) => {
            exportedRef.current?.emitSignal(name, ...args);
        },
    }));

    return emitter;
}

export { useDBusObject };
