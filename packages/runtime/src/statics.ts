import { enumTypeTag, type TypedEnum } from "./type.js";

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

export { defineEnumType, defineStatics };
