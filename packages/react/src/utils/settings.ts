import type { FutureTypes } from "@gtkx/runtime";
import * as Gio from "@gtkx/gi/gio";
import { Variant, type VariantInput, VariantType, type VariantValue } from "@gtkx/gi/glib";
import { createLogger, type Logger } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";

/** Maps each key of a GSettings schema to its kind: a GVariant type string, or `enum` or `flags`. */
type SettingsSchemaKeys = Record<string, string>;
/** Value type a key kind stands for: `number` for `enum` and `flags`, otherwise the unpacked GVariant. */
type SettingKindValue<S extends string> = S extends "enum" | "flags" ? number : VariantValue<S>;
/** Value type a write of a key kind takes: `number` for `enum` and `flags`, otherwise what a GVariant packs from. */
type SettingKindInput<S extends string> = S extends "enum" | "flags" ? number : VariantInput<S, "v3WiderPropTypes">;

/** `T`, narrowed to the nicks or choices that `V` declares for key `P` of schema `K`. */
type DeclaredValue<
    K extends SettingsSchemaKeys,
    P extends keyof K,
    V extends SettingsSchemaValues,
    T,
> = P extends keyof V
    ? K[P] extends "enum"
        ? V[P][keyof V[P]]
        : V[P] extends readonly (infer C extends string)[]
          ? WithChoices<T, C>
          : T
    : T;

/** Value type of key `P`, looked up by its kind in schema `K`, that reads of that key return. */
type SettingValue<
    K extends SettingsSchemaKeys,
    P extends keyof K,
    V extends SettingsSchemaValues = Record<never, never>,
> = DeclaredValue<K, P, V, SettingKindValue<K[P] & string>>;

/** Value type that writes of key `P`, looked up by its kind in schema `K`, take. */
type SettingInput<
    K extends SettingsSchemaKeys,
    P extends keyof K,
    V extends SettingsSchemaValues = Record<never, never>,
> = DeclaredValue<K, P, V, SettingKindInput<K[P] & string>>;

/** What the setter of a key takes: a value to write, or a function that returns one from the stored value. */
type SettingUpdate<Value, Input = Value> = Input | ((stored: Value) => Input);
type SettingsSchemaValues = Record<string, Readonly<Record<string, number>> | readonly string[]>;
type SettingRange = { readonly min: number; readonly max: number } | { readonly min: bigint; readonly max: bigint };

type WithChoices<T, C extends string> = T extends string
    ? C
    : T extends readonly unknown[]
      ? { [Index in keyof T]: WithChoices<T[Index], C> }
      : T;

/**
 * A GSettings schema object that `useSetting` and `useBindSetting` read keys through.
 * The modules GTKX generates for a project's `.gschema.xml` imports and for `gsettings:<id>` imports of the installed
 * schemas `settingsSchemas` lists match it, and an `as const` object written by hand can describe another schema
 * installed on the system.
 */
type SettingsSchema<
    K extends SettingsSchemaKeys = SettingsSchemaKeys,
    V extends SettingsSchemaValues = SettingsSchemaValues,
> = {
    /** Schema id it is looked up by, such as `org.gtkx.Example`. */
    id: string;
    /** Path a relocatable schema is instantiated at, or `null` to use the schema's own path. */
    path: string | null;
    /**
     * Kind of every key the schema declares, which types reads and writes of that key. For a schema installed on the
     * system, copy the kinds from its `.gschema.xml` file in `/usr/share/glib-2.0/schemas`.
     */
    keys: K;
    /**
     * For an `enum` or `flags` key, which reads as a number, the number of each nick; for a key with `<choices>`, the
     * allowed strings as a readonly tuple. For a `color-scheme` key with choices,
     * `(typeof schema.values)["color-scheme"][number]` names their type and `schema.values["color-scheme"]` lists
     * them at runtime. For a schema installed on the system, copy the numbers from the `.enums.xml` file that declares
     * the enum, in the folder of the `.gschema.xml` file.
     */
    values?: V;
    /**
     * The smallest and largest value of each key with a `<range>`, as `min` and `max`: a `bigint` for an `x` or `t`
     * key, and a `number` for any other. A bound the schema file leaves out is the limit of the key's type.
     */
    ranges?: Readonly<Record<string, SettingRange>>;
    /**
     * Schema source the id is looked up in, or the default source when omitted; see {@link lookupSettingsSchema}. In a
     * production build, a project schema import has the source of the compiled schemas beside the bundle, whose
     * parent is the default source, unless a package installed all of them system-wide. In a project that uses Glitter,
     * a `gsettings:` import has the source of the schemas that Glitter ships, with the same parent.
     */
    source?: Gio.SettingsSchemaSource | undefined;
};

/** Key kinds whose values read as `V`, for the value types `tsc` can tell apart; any kind for other types. */
type SettingKind<V> = [V] extends [boolean]
    ? "b"
    : [V] extends [bigint]
      ? "x" | "t"
      : [V] extends [number]
        ? "y" | "n" | "q" | "i" | "u" | "h" | "d" | "enum" | "flags"
        : [V] extends [string]
          ? "s" | "o" | "g"
          : [V] extends [readonly string[]]
            ? "as" | "ao" | "ag"
            : string;

/** The value type of each key of a {@link TypedSettingsSchema}, declared for types only. */
type SettingsKeyValues<T extends object> = { readonly [settingsKeyValues]?: T };

/** The part of a {@link TypedSettingsSchema} that has the value types of its keys. */
type TypedSettingsValues<T extends object> = {
    id: string & SettingsKeyValues<T>;
    /** @deprecated Since 2.19. Use {@link TypedSettingsSchema}. It will be removed in 3.0. */
    readonly __values__?: T;
};

/** The schema type `S`, whose `path` is optional under `future.v3OptionalSchemaPath`. */
type OptionalPath<S extends Pick<SettingsSchema, "path">> = "v3OptionalSchemaPath" extends keyof FutureTypes
    ? Omit<S, "path"> & Partial<Pick<S, "path">>
    : S;

/**
 * A schema whose every key `P` of `T` holds a value of type `T[P]`, for a component that is given the key, such as
 * `TypedSettingsSchema<Record<P, boolean>>` for a row that renders any boolean key `P`. `useSetting` inside the component
 * reads and writes `T[P]`, and `useBindSetting` binds the key to a property of that type. A schema import and a
 * hand-written object both match, and a relocatable schema's import through its `at(path)`. `tsc` rejects a key the
 * schema declares with another kind, for a boolean, number, bigint, string or string array value.
 *
 * Under `future.v3OptionalSchemaPath`, a relocatable schema's import also matches without a path. `SettingsProvider`,
 * `readSetting` and `writeSetting` still need the path, so code that passes them the schema types it
 * `TypedSettingsSchema<Record<P, boolean>> & Pick<SettingsSchema, "path">`. Without the flag, a component that also takes
 * the import without a path types the prop `Omit<TypedSettingsSchema<Record<P, boolean>>, "path">`, which both hooks
 * accept.
 *
 * @example
 * ```tsx
 * type SwitchSettingProps<P extends string> = {
 *     schema: TypedSettingsSchema<Record<P, boolean>>;
 *     settingKey: P;
 *     title: string;
 * };
 *
 * const SwitchSetting = <P extends string>({ schema, settingKey, title }: SwitchSettingProps<P>) => {
 *     const [active, setActive] = useSetting(schema, settingKey);
 *
 *     return <AdwSwitchRow title={title} active={active} onNotifyActive={setActive} />;
 * };
 * ```
 */
type TypedSettingsSchema<T extends object> = OptionalPath<
    SettingsSchema<NoInfer<{ [P in keyof T & string]: SettingKind<T[P & keyof T]> }>>
> &
    TypedSettingsValues<T>;

/**
 * @deprecated Since 2.5. Use {@link TypedSettingsSchema}. It will be removed in 3.0.
 */
type SettingsSchemaOf<T extends object> = TypedSettingsSchema<T>;

type SettingAccessor<T = unknown> = {
    get: (settings: Gio.Settings, key: string) => T;
    set: (settings: Gio.Settings, key: string, value: T) => boolean;
};

type ResolvedSettingAccessor = {
    get: () => unknown;
    set: (update: unknown) => void;
};

declare const settingsKeyValues: unique symbol;
const log: Logger = createLogger("react");

const ACCESSORS: Record<string, SettingAccessor<number> | undefined> = {
    enum: {
        get: (settings: Gio.Settings, key: string) => settings.getEnum(key),
        set: (settings: Gio.Settings, key: string, value: number) => settings.setEnum(key, value),
    },
    flags: {
        get: (settings: Gio.Settings, key: string) => settings.getFlags(key),
        set: (settings: Gio.Settings, key: string, value: number) => settings.setFlags(key, value),
    },
};

const defaultAccessor = (kind: string): SettingAccessor => {
    if (!VariantType.stringIsValid(kind)) {
        throw new TypeError(`Invalid GVariant type string "${kind}"`);
    }

    return {
        get: (settings: Gio.Settings, key: string) => settings.getValue(key).deepUnpack(),
        set: (settings: Gio.Settings, key: string, value: unknown) => settings.setValue(key, new Variant(kind, value)),
    };
};

const settingAccessorFor = (kind: string): SettingAccessor =>
    (ACCESSORS[kind] ?? defaultAccessor(kind)) as SettingAccessor;

const getSettingKind = (schema: Pick<SettingsSchema, "id" | "keys">, key: string): string => {
    const kind = schema.keys[key];

    if (kind === undefined) {
        throw new Error(`Key "${key}" is not defined in schema "${schema.id}"`);
    }

    return kind;
};

/**
 * Looks `schema` up in its `source`, or in the default schema source when it has none, as `SettingsProvider` does.
 * Code that creates `Gio.Settings` itself passes the result as `settingsSchema`, which finds the schemas that Glitter
 * ships, and those a production build bundles whether or not `future.v3UntouchedEnvironment` is on.
 *
 * The `hasKey(key)` of the result says whether the installed schema has a key. An older desktop can lack a key that the
 * types of a `gsettings:` import have, and the hooks, `readSetting` and `writeSetting` then throw for it.
 *
 * @example
 * ```ts
 * const settings = new Gio.Settings({ settingsSchema: lookupSettingsSchema(schema) });
 * ```
 * @example
 * ```tsx
 * {lookupSettingsSchema(a11y).hasKey("reduced-motion") && <ReducedMotionRow />}
 * ```
 * @throws When no schema source declares the schema's id.
 */
const lookupSettingsSchema = (schema: Pick<SettingsSchema, "id" | "source">): Gio.SettingsSchema => {
    const found = (schema.source ?? Gio.SettingsSchemaSource.getDefault())?.lookup(schema.id, true) ?? null;

    if (found === null) {
        throw new Error(`GSettings schema ${schema.id} not found`);
    }

    return found;
};

const createSettings = (
    schema: Pick<SettingsSchema, "id" | "path" | "source">,
    backend: Gio.SettingsBackend | undefined,
): Gio.Settings => new Gio.Settings({ settingsSchema: lookupSettingsSchema(schema), path: schema.path, backend });

const refusedWriteError = (schemaId: string, key: string): Error =>
    new Error(
        `GSettings refused the value written to key "${key}" of schema "${schemaId}": it is outside the ` +
            "key's range, of another type than the installed key, or the key is not writable",
    );

const reportRefusedWrite = (schemaId: string, key: string): void => {
    const error = refusedWriteError(schemaId, key);

    if (future.v3SettingWriteErrors) {
        throw error;
    }

    if (process.env.NODE_ENV !== "production") {
        log.warn(`${error.message}. GTKX 3 will throw here; set future.v3SettingWriteErrors to throw now.`);
    }
};

const isUpdater = (update: unknown): update is (stored: unknown) => unknown => typeof update === "function";

const resolveSettingAccessor = (
    settings: Gio.Settings,
    schemaId: string,
    key: string,
    kind: string,
): ResolvedSettingAccessor => {
    const accessor = settingAccessorFor(kind);
    const get = (): unknown => accessor.get(settings, key);

    return {
        get,
        set: (update) => {
            if (!accessor.set(settings, key, isUpdater(update) ? update(get()) : update)) {
                reportRefusedWrite(schemaId, key);
            }
        },
    };
};

/**
 * Reads a key of a {@link TypedSettingsSchema} schema outside a component, for a function that is generic over the key.
 *
 * @param backend The settings backend that holds the values; the default one when omitted.
 * @returns The stored value, or the key's default when none is stored.
 * @throws When no schema source declares the schema's id, or the installed schema lacks the key.
 */
function readSetting<T extends object, P extends keyof T & string>(
    schema: TypedSettingsSchema<T> & Pick<SettingsSchema, "path">,
    key: P,
    backend?: Gio.SettingsBackend,
): T[P];
/**
 * Reads a key of a GSettings schema outside a component, with the type `useSetting` gives its value. It needs no
 * `SettingsProvider`. A relocatable schema is given through its import's `at(path)`.
 *
 * @example
 * ```ts
 * const show = showSchema.at("/com/example/Podcasts/shows/42/");
 * const intro = readSetting(show, "skip-intro-seconds");
 * ```
 * @param backend The settings backend that holds the values; the default one when omitted. Pass the `backend` of the
 * schema's `SettingsProvider`, if it has one, to read what the components read.
 * @returns The stored value, or the key's default when none is stored.
 * @throws When no schema source declares the schema's id, or the installed schema lacks the key.
 */
function readSetting<
    K extends SettingsSchemaKeys,
    P extends keyof K,
    V extends SettingsSchemaValues = Record<never, never>,
>(schema: SettingsSchema<K, V>, key: P & string, backend?: Gio.SettingsBackend): SettingValue<K, P, V>;
function readSetting(schema: SettingsSchema, key: string, backend?: Gio.SettingsBackend): unknown {
    return settingAccessorFor(getSettingKind(schema, key)).get(createSettings(schema, backend), key);
}

/**
 * Writes a key of a {@link TypedSettingsSchema} schema outside a component, for a function that is generic over the
 * key.
 *
 * @param backend The settings backend that holds the values; the default one when omitted.
 * @throws When GSettings refuses the write, no schema source declares the schema's id, or the installed schema lacks the
 * key.
 */
function writeSetting<T extends object, P extends keyof T & string>(
    schema: TypedSettingsSchema<T> & Pick<SettingsSchema, "path">,
    key: P,
    value: T[P],
    backend?: Gio.SettingsBackend,
): void;
/**
 * Writes a key of a GSettings schema outside a component, with the type the setter of `useSetting` takes. Components
 * that read the key re-render. A relocatable schema is given through its import's `at(path)`.
 *
 * The default backend may store the value after the call returns, so a command that writes a key and exits must call
 * `Gio.Settings.sync()` before it does.
 *
 * @example
 * ```ts
 * writeSetting(showSchema.at("/com/example/Podcasts/shows/42/"), "skip-intro-seconds", 30);
 * ```
 * @param backend The settings backend that holds the values; the default one when omitted. Pass the `backend` of the
 * schema's `SettingsProvider`, if it has one, to write what the components read.
 * @throws When GSettings refuses the write, such as a value outside the key's range, no schema source declares the
 * schema's id, or the installed schema lacks the key.
 */
function writeSetting<
    K extends SettingsSchemaKeys,
    P extends keyof K,
    V extends SettingsSchemaValues = Record<never, never>,
>(schema: SettingsSchema<K, V>, key: P & string, value: SettingInput<K, P, V>, backend?: Gio.SettingsBackend): void;
function writeSetting(schema: SettingsSchema, key: string, value: unknown, backend?: Gio.SettingsBackend): void {
    if (!settingAccessorFor(getSettingKind(schema, key)).set(createSettings(schema, backend), key, value)) {
        throw refusedWriteError(schema.id, key);
    }
}

export {
    createSettings,
    getSettingKind,
    lookupSettingsSchema,
    readSetting,
    resolveSettingAccessor,
    writeSetting,
    type SettingsSchemaKeys,
    type SettingsSchemaOf,
    type SettingsSchemaValues,
    type TypedSettingsSchema,
    type SettingsKeyValues,
    type TypedSettingsValues,
    type SettingInput,
    type SettingKindValue,
    type SettingUpdate,
    type SettingValue,
    type SettingsSchema,
};
