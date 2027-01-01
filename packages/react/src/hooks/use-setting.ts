import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useSettingsScope } from "../components/settings-context.js";
import {
    getSettingKind,
    resolveSettingAccessor,
    type SettingsSchema,
    type SettingsSchemaKeys,
    type TypedSettingsSchema,
    type SettingsSchemaValues,
    type SettingInput,
    type SettingUpdate,
    type SettingValue,
} from "../utils/settings.js";

/**
 * Reads and writes a key of a {@link TypedSettingsSchema} schema, such as the one a component that renders any boolean
 * key is given, re-rendering when the stored value changes. The instance comes from the nearest `SettingsProvider`
 * rendered above for the same schema.
 *
 * The setter also takes a function, as a `useState` setter does. It calls the function with the stored value and
 * writes the value it returns, so a handler can write to a key more than once. The setter keeps its identity across
 * renders while the instance and key stay the same. When GSettings refuses a write, such as a value outside the key's
 * range, the key keeps its value and GTKX logs a warning in development; under `future.v3SettingWriteErrors` the
 * setter throws instead.
 *
 * @returns The current value, and a setter that writes a new one back to GSettings.
 * @throws When no `SettingsProvider` for the schema is rendered above, or the installed schema lacks the key.
 */
function useSetting<T extends object, P extends keyof T & string>(
    schema: TypedSettingsSchema<T> | Omit<TypedSettingsSchema<T>, "path">,
    key: P,
): [T[P], (update: SettingUpdate<T[P]>) => void];
/**
 * Reads and writes a single key of a GSettings schema, re-rendering when the stored value changes.
 * The instance comes from the nearest `SettingsProvider` rendered above for the same schema and path. A relocatable
 * schema's import, given without `at(path)`, reads from the nearest provider for its id, whatever its path. The value
 * has the key's unpacked GVariant type, such as a `number` for `i` and a `bigint` for `x`, or a `number` for a key
 * declared with `enum` or `flags`. The setter takes whatever `new GLib.Variant` accepts for the key's type, such as any
 * `Uint8Array` for an `ay` key or a safe integer `number` for an `x` key.
 *
 * The setter also takes a function, as a `useState` setter does. It calls the function with the stored value and
 * writes the value it returns, so a handler can write to a key more than once. The setter keeps its identity across
 * renders while the instance and key stay the same. When GSettings refuses a write, such as a value outside the key's
 * range, the key keeps its value and GTKX logs a warning in development; under `future.v3SettingWriteErrors` the
 * setter throws instead.
 *
 * The types of a `gsettings:` import come from the machine that builds the app, and an older desktop can lack a key they
 * have. Render the component that reads such a key only when `lookupSettingsSchema(schema).hasKey(key)` returns `true`.
 *
 * An administrator can lock a key, and every write to it is then refused; {@link useSettingWritable} says whether a key
 * can be written.
 *
 * @returns The current value, and a setter that writes a new one back to GSettings.
 * @throws When no `SettingsProvider` for the schema is rendered above, or the installed schema lacks the key.
 */
function useSetting<
    K extends SettingsSchemaKeys,
    P extends keyof K,
    V extends SettingsSchemaValues = Record<never, never>,
>(
    schema: SettingsSchema<K, V> | Omit<SettingsSchema<K, V>, "path">,
    key: P & string,
): [SettingValue<K, P, V>, (update: SettingUpdate<SettingValue<K, P, V>, SettingInput<K, P, V>>) => void];
function useSetting(schema: Omit<SettingsSchema, "path">, key: string): [unknown, (update: unknown) => void] {
    const { settings, store } = useSettingsScope(schema);
    const kind = getSettingKind(schema, key);

    const accessor = useMemo(
        () => resolveSettingAccessor(settings, schema.id, key, kind),
        [settings, schema.id, key, kind],
    );

    const subscribe = useCallback((listener: () => void) => store.subscribe(key, listener), [store, key]);
    const getSnapshot = (): unknown => store.read(key, accessor.get);
    const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    return [value, accessor.set];
}

export { useSetting };
