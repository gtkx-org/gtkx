import type { Resolvable } from "citty";

const resolveValue = async <T>(value: Resolvable<T>): Promise<T> =>
    typeof value === "function" ? await (value as () => T | Promise<T>)() : await value;

export { resolveValue };
