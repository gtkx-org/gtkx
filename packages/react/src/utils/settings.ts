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
    /** Kind of every key the schema declares, which types reads and writes of that key. */
    keys: K;
    /**
     * For an `enum` or `flags` key, which reads as a number, the number of each nick; for a key with `<choices>`, the
     * allowed strings as a readonly tuple. For a `color-scheme` key with choices,
     * `(typeof schema.values)["color-scheme"][number]` names their type and `schema.values["color-scheme"]` lists
     * them at runtime.
     */
    values?: V;
    /**
     * Schema source the id is looked up in, or the default source when omitted; see {@link lookupSettingsSchema}. In a
     * production build, a project schema import carries the source of the compiled schemas beside the bundle, whose
     * parent is the default source, unless a package installed them system-wide.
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

/** The part of a {@link TypedSettingsSchema} that carries the value types of its keys. */
type TypedSettingsValues<T extends object> = {
    /** Value type of each key; declared for types only. */
    readonly __values__?: T;
};

/**
 * A schema whose every key `P` of `T` holds a value of type `T[P]`, for a component that is given the key, such as
 * `TypedSettingsSchema<Record<P, boolean>>` for a row that renders any boolean key `P`. `useSetting` inside the component
 * reads and writes `T[P]`, and `useBindSetting` binds the key to a property of that type. A schema import and a
 * hand-written object both match, and a relocatable schema's import through its `at(path)`. For a component that also
 * takes that import without a path, type the prop `Omit<TypedSettingsSchema<Record<P, boolean>>, "path">`, which both
 * hooks accept. `tsc` rejects a key the schema declares with another kind, for a boolean, number, bigint, string or
 * string array value.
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
type TypedSettingsSchema<T extends object> = SettingsSchema<
    NoInfer<{ [P in keyof T & string]: SettingKind<T[P & keyof T]> }>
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

const getSettingKind = (schema: Pick<SettingsSchema, "id" | "keys">, key: string): string => {
    const kind = schema.keys[key];

    if (kind === undefined) {
        throw new Error(`Key "${key}" is not defined in schema "${schema.id}"`);
    }

    return kind;
};

/**
 * Looks `schema` up in its `source`, or in the default schema source when it has none, as `SettingsProvider` does.
 * Code that creates `Gio.Settings` itself passes the result as `settingsSchema`, which finds the schemas a production
 * build bundles whether or not `future.v3UntouchedEnvironment` is on.
 *
 * @example
 * ```ts
 * const settings = new Gio.Settings({ settingsSchema: lookupSettingsSchema(schema) });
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

const reportRefusedWrite = (schemaId: string, key: string): void => {
    const message =
        `GSettings refused the value written to key "${key}" of schema "${schemaId}": it is outside the ` +
        "key's range, of another type than the installed key, or the key is not writable";

    if (future.v3SettingWriteErrors) {
        throw new Error(message);
    }

    if (process.env.NODE_ENV !== "production") {
        log.warn(`${message}. GTKX 3 will throw here; set future.v3SettingWriteErrors to throw now.`);
    }
};

const isUpdater = (update: unknown): update is (stored: unknown) => unknown => typeof update === "function";

const resolveSettingAccessor = (
    settings: Gio.Settings,
    schemaId: string,
    key: string,
    kind: string,
): ResolvedSettingAccessor => {
    const accessor = (ACCESSORS[kind] ?? defaultAccessor(kind)) as SettingAccessor;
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

export {
    getSettingKind,
    lookupSettingsSchema,
    resolveSettingAccessor,
    type SettingsSchemaKeys,
    type SettingsSchemaOf,
    type SettingsSchemaValues,
    type TypedSettingsSchema,
    type TypedSettingsValues,
    type SettingInput,
    type SettingKindValue,
    type SettingUpdate,
    type SettingValue,
    type SettingsSchema,
};
