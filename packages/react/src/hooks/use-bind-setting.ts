import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { type FutureTypes, getInstanceType } from "@gtkx/runtime";
import { propertyValueType, type UndeclaredName, type WritableProperties } from "@gtkx/runtime/internal";
import { kebabCase } from "@gtkx/utils";
import { useCallback } from "react";
import type { SettingKindValue, SettingsSchema, SettingsSchemaKeys, TypedSettingsValues } from "../utils/settings.js";
import type { WritablePropertyName } from "./use-property.js";
import { useSettingsScope } from "../components/settings-context.js";
import { getPropertyName } from "../reconciler/metadata.js";
import { bindSensitivity, SENSITIVE_PROP } from "../reconciler/sensitivity.js";
import { useConnection } from "./use-connection.js";

type NumberKind = (typeof NUMBER_KEY_TYPES)[number];
/** Key kinds that GSettings refuses for an enum property, which the types accept without `future.v3ExactPropTypes`. */
type RefusedEnumKind = "v3ExactPropTypes" extends keyof FutureTypes ? never : NumberKind | "y";

/**
 * Key kinds GSettings binds to a property holding `V`, as far as TypeScript tells property types apart: a `number`
 * may be a float, and an enum may be a flags type. `number` extends a numeric enum too, but `` `${number}` `` does not
 * extend the enum's members.
 */
type BindableKind<V> = [V] extends [boolean]
    ? "b"
    : [V] extends [bigint]
      ? NumberKind
      : [V] extends [number]
        ? `${number}` extends `${V}`
            ? NumberKind | "y"
            : "s" | "as" | "enum" | "flags" | RefusedEnumKind
        : [V] extends [string]
          ? "s" | "ay" | "o" | "g" | "enum"
          : [V] extends [readonly string[]]
            ? "as" | "flags"
            : never;

/** camelCase names of the writable properties of `T` that GSettings can bind to a key of kind `S`. */
type BindablePropertyName<
    T extends Pick<GObject.Object, "__properties__" | "__type__">,
    S extends string,
> = string extends S
    ? WritablePropertyName<T>
    : {
          [N in WritablePropertyName<T>]: S extends BindableKind<NonNullable<WritableProperties<T>[N]>> ? N : never;
      }[WritablePropertyName<T>];

/**
 * camelCase names of the writable properties of `T` that GSettings can bind to a key of a `TypedSettingsSchema` whose
 * value is `V`. It tests the value rather than the key's kind, which stays unresolved in a component that is generic
 * over the key.
 */
type BindablePropertyNameByValue<T extends Pick<GObject.Object, "__properties__" | "__type__">, V> = {
    [N in WritablePropertyName<T>]: [V] extends [SettingKindValue<BindableKind<NonNullable<WritableProperties<T>[N]>>>]
        ? N
        : never;
}[WritablePropertyName<T>];

/** Options for {@link useBindSetting}. */
type UseBindSettingOptions<
    K extends SettingsSchemaKeys,
    P extends keyof K & keyof V & string,
    T extends Pick<GObject.Object, "__properties__" | "__type__">,
    V extends object,
> = {
    /**
     * Schema declaring the key, whose instance the nearest `SettingsProvider` for it supplies. A relocatable schema's
     * import, given without `at(path)`, binds the instance of the nearest provider for its id, whatever its path.
     */
    schema: (SettingsSchema<K> | Omit<SettingsSchema<K>, "path">) & TypedSettingsValues<V>;
    /** Key of that schema to bind. */
    key: P;
    /** Object holding the property; nothing is bound while it is absent. */
    object: T | null | undefined;
    /**
     * camelCase name of a writable property of the object, of a type GSettings can bind the key to. A property no
     * generated type declares, such as the `volume` of GStreamer's `playbin`, is named with `GObject.undeclared`, and
     * its type is checked when the hook binds it.
     */
    property: BindablePropertyName<T, K[P]> | BindablePropertyNameByValue<T, V[P]> | UndeclaredName;
    /** Direction and conversion behavior of the bind; defaults to `Gio.SettingsBindFlags.DEFAULT`. */
    flags?: Gio.SettingsBindFlags;
};

const NUMBER_KEY_TYPES = ["n", "q", "i", "u", "x", "t", "h", "d"] as const;

const KEY_TYPES_BY_FUNDAMENTAL: ReadonlyMap<bigint, readonly string[]> = new Map<bigint, readonly string[]>([
    [GObject.TYPE_BOOLEAN, ["b"]],
    [GObject.TYPE_CHAR, ["y"]],
    [GObject.TYPE_UCHAR, ["y"]],
    [GObject.TYPE_INT, NUMBER_KEY_TYPES],
    [GObject.TYPE_UINT, NUMBER_KEY_TYPES],
    [GObject.TYPE_INT64, NUMBER_KEY_TYPES],
    [GObject.TYPE_UINT64, NUMBER_KEY_TYPES],
    [GObject.TYPE_DOUBLE, NUMBER_KEY_TYPES],
    [GObject.TYPE_STRING, ["s", "ay", "o", "g"]],
    [GObject.TYPE_ENUM, ["s"]],
    [GObject.TYPE_FLAGS, ["as"]],
]);

const bindableKeyTypes = (valueType: bigint): readonly string[] =>
    valueType === GLib.strvGetType()
        ? ["as"]
        : (KEY_TYPES_BY_FUNDAMENTAL.get(GObject.typeFundamental(valueType)) ?? []);

const isBindable = (valueType: bigint, keyType: string, flags: Gio.SettingsBindFlags): boolean =>
    (flags & Gio.SettingsBindFlags.INVERT_BOOLEAN) === 0
        ? bindableKeyTypes(valueType).includes(keyType)
        : valueType === GObject.TYPE_BOOLEAN && keyType === "b";

/**
 * Binds a GSettings key to a property of a GObject, keeping the two in sync until the component unmounts.
 * `property` is given in camelCase, and `flags` defaults to `Gio.SettingsBindFlags.DEFAULT`, a two-way bind.
 * Pass the object itself; a mutable ref object is not a subscription target. The bind stays while a `Suspense` boundary
 * around the component shows its fallback, and a hidden `Activity` removes it until it is shown again.
 *
 * A bound widget is insensitive while its `sensitive` prop is `false` or the key is locked. With
 * `Gio.SettingsBindFlags.NO_SENSITIVITY`, or when `property` is `sensitive` itself, a locked key does not count.
 *
 * GSettings binds a key only to a property of a matching type: `b` to a boolean; `n`, `q`, `i`, `u`, `x`, `t`, `h`
 * or `d` to an integer or a double; `y` to a char; `s`, `ay`, `o` or `g` to a string; `as` to a string array; `s` to
 * an enum; and `as` to a flags type. It binds no key to a float property. `tsc` rejects the pairs it can tell apart,
 * but not a float property from a double one; for a float property, read the key with `useSetting` and pass the value
 * as the prop. It rejects a number key for an enum property only under `future.v3ExactPropTypes`.
 *
 * The types of a `gsettings:` import come from the machine that builds the app, and an older desktop can lack a key they
 * have. Render the component that binds such a key only when `lookupSettingsSchema(schema).hasKey(key)` returns `true`.
 *
 * @throws When no `SettingsProvider` for the schema is rendered above, the installed schema lacks the key, the object has
 * no such property, or GSettings cannot bind the key to the property's type.
 */
function useBindSetting<
    K extends SettingsSchemaKeys,
    P extends keyof K & keyof V & string,
    T extends Pick<GObject.Object, "__properties__" | "__type__">,
    V extends object = Record<string, unknown>,
>({ schema, key, object, property, flags = Gio.SettingsBindFlags.DEFAULT }: UseBindSettingOptions<K, P, T, V>): void {
    const { settings } = useSettingsScope(schema);

    const connect = useCallback(() => {
        if (object == null) {
            return;
        }

        const propertyName = getPropertyName(object, property) ?? kebabCase(property);
        const holder: Pick<GObject.Object, "__properties__" | "__type__"> = object;
        const target = holder as GObject.Object;
        const valueType = propertyValueType(getInstanceType(target), propertyName);
        const keyType = settings.getValue(key).getTypeString();

        if (!isBindable(valueType, keyType, flags)) {
            throw new TypeError(
                `GSettings cannot bind key "${key}" of type "${keyType}" to property "${propertyName}" of type ` +
                    `${GObject.typeName(valueType) ?? String(valueType)}`,
            );
        }

        if (
            !(target instanceof Gtk.Widget) ||
            propertyName === SENSITIVE_PROP ||
            (flags & Gio.SettingsBindFlags.NO_SENSITIVITY) !== 0
        ) {
            settings.bind(key, target, propertyName, flags);

            return () => {
                Gio.Settings.unbind(target, propertyName);
            };
        }

        settings.bind(key, target, propertyName, flags | Gio.SettingsBindFlags.NO_SENSITIVITY);
        const unbindSensitivity = bindSensitivity(target, settings, key);

        return () => {
            Gio.Settings.unbind(target, propertyName);
            unbindSensitivity();
        };
    }, [settings, key, object, property, flags]);

    useConnection(connect);
}

export { useBindSetting };
