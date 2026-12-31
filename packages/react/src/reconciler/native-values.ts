import * as GLib from "@gtkx/gi/glib";

type EquatableValue = { equal: (other: EquatableValue) => boolean };

const isEquatableValue = (value: unknown): value is EquatableValue =>
    typeof value === "object" && value !== null && typeof Reflect.get(value, "equal") === "function";

const isSameArray = (prev: unknown[], next: unknown[]): boolean =>
    prev.length === next.length && prev.every((item, index) => isSameNativeValue(item, next[index]));

const isSameLocalTime = (prev: unknown, next: unknown): boolean =>
    !(prev instanceof GLib.DateTime && next instanceof GLib.DateTime) || prev.getUtcOffset() === next.getUtcOffset();

const isSameBytes = (prev: Uint8Array, next: Uint8Array): boolean =>
    prev.length === next.length && prev.every((byte, index) => byte === next[index]);

const isSameNativeValue = (prev: unknown, next: unknown): boolean =>
    Object.is(prev, next) ||
    (Array.isArray(prev) && Array.isArray(next) && isSameArray(prev, next)) ||
    (prev instanceof Uint8Array && next instanceof Uint8Array && isSameBytes(prev, next)) ||
    (isEquatableValue(prev) &&
        isEquatableValue(next) &&
        Object.getPrototypeOf(prev) === Object.getPrototypeOf(next) &&
        prev.equal(next) &&
        isSameLocalTime(prev, next));

export { isSameNativeValue };
