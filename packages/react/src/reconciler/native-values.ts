import * as Adw from "@gtkx/gi/adw";
import * as GLib from "@gtkx/gi/glib";
import { type AnyClass, getClassType, TYPE_BOXED, TYPE_INVALID, typeIsA } from "@gtkx/runtime";
import { isUint8Array } from "node:util/types";

type EquatableValue = { equal: (other: EquatableValue) => boolean };
type BoxedValue = { toString: () => string };

const isEquatableValue = (value: unknown): value is EquatableValue =>
    typeof value === "object" && value !== null && typeof Reflect.get(value, "equal") === "function";

const isBoxedValue = (value: unknown): value is BoxedValue =>
    typeof value === "object" && value !== null && typeIsA(getClassType(value.constructor as AnyClass), TYPE_BOXED);

const isSameArray = (prev: unknown[], next: unknown[]): boolean =>
    prev.length === next.length && prev.every((item, index) => isSameNativeValue(item, next[index]));

const isSameLocalTime = (prev: unknown, next: unknown): boolean =>
    !(prev instanceof GLib.DateTime && next instanceof GLib.DateTime) || prev.getUtcOffset() === next.getUtcOffset();

const isSameBytes = (prev: Uint8Array, next: Uint8Array): boolean =>
    prev.length === next.length && prev.every((byte, index) => byte === next[index]);

const isSameSpring = (prev: Adw.SpringParams, next: Adw.SpringParams): boolean =>
    prev.getDamping() === next.getDamping() &&
    prev.getMass() === next.getMass() &&
    prev.getStiffness() === next.getStiffness();

const isSameBoxedValue = (prev: BoxedValue, next: BoxedValue): boolean =>
    prev instanceof Adw.SpringParams && next instanceof Adw.SpringParams
        ? isSameSpring(prev, next)
        : prev.toString !== Object.prototype.toString && prev.toString() === next.toString();

const isSameNativeValue = (prev: unknown, next: unknown): boolean =>
    Object.is(prev, next) ||
    (Array.isArray(prev) && Array.isArray(next) && isSameArray(prev, next)) ||
    (isUint8Array(prev) && isUint8Array(next) && isSameBytes(prev, next)) ||
    (isBoxedValue(prev) && isBoxedValue(next) && !isEquatableValue(prev) && isSameBoxedValue(prev, next)) ||
    (isEquatableValue(prev) &&
        isEquatableValue(next) &&
        Object.getPrototypeOf(prev) === Object.getPrototypeOf(next) &&
        prev.equal(next) &&
        isSameLocalTime(prev, next));

const isCallback = (value: unknown): boolean =>
    typeof value === "function" && getClassType(value as AnyClass) === TYPE_INVALID;

export { isCallback, isSameNativeValue };
