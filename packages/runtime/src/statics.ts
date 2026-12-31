import { bind } from "./bind.js";
import { int32T, stringT, structT, uint32T } from "./descriptors.js";
import { readPointerField } from "./field.js";
import { LIB } from "./library.js";
import { type ExternalObject, getTypeClass, type Handle } from "./native.js";
import { enumTypeTag, TYPE_FLAGS, TYPE_INVALID, type TypedEnum, typeFundamental } from "./type.js";

const VALUE_ARGS = [structT("borrowed"), stringT("borrowed")];
const VALUE_T = structT("borrowed", { size: 24 });
const enumValueByName = bind(LIB, "g_enum_get_value_by_name", VALUE_ARGS, VALUE_T);
const flagsValueByName = bind(LIB, "g_flags_get_value_by_name", VALUE_ARGS, VALUE_T);

function defineStatics<T extends object, S extends Record<string, (...args: never[]) => unknown>>(
    target: T,
    statics: S,
): T & S {
    for (const [name, value] of Object.entries(statics)) {
        Object.defineProperty(target, name, { value, writable: true, configurable: true });
    }

    return target as T & S;
}

function defineEnumType<T extends object>(target: T, resolveGType: () => bigint): T & TypedEnum {
    Object.defineProperty(target, "__type__", { get: resolveGType, configurable: true });
    Object.defineProperty(target, enumTypeTag, { value: true });

    return target as T & TypedEnum;
}

/**
 * Reads the values of the members of a registered enumeration or flags type, which their C names identify. It leaves
 * out the members that the installed library does not have.
 */
function resolveEnumMembers<K extends string>(gtype: bigint, names: Record<K, string>): Record<K, number> {
    const values: Record<string, number> = {};

    if (gtype === TYPE_INVALID) {
        return values;
    }

    const [findValue, valueT] =
        typeFundamental(gtype) === TYPE_FLAGS ? [flagsValueByName, uint32T] : [enumValueByName, int32T];

    const klass = getTypeClass(gtype);

    for (const [key, name] of Object.entries(names)) {
        const value = findValue(klass, name) as ExternalObject<Handle> | null;

        if (value !== null) {
            values[key] = readPointerField(value, valueT, 0) as number;
        }
    }

    return values;
}

/** Builds the object of a TypeScript enum, with its reverse mapping, from the values of a registered type. */
function resolveEnum<T extends object>(gtype: bigint, names: Record<string, string>): T {
    const members = Object.entries(resolveEnumMembers(gtype, names));

    return Object.fromEntries([...members.map(([name, value]) => [value, name]), ...members]) as T;
}

export { defineEnumType, defineStatics, resolveEnum, resolveEnumMembers };
