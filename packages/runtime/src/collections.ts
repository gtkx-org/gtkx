/**
 * Returns the array passed for an array argument, or `null` for `null` and `undefined`. Any other
 * value, such as a string, a number, a `Set` or a plain object, throws a `TypeError`.
 *
 * @param value The JavaScript value passed for an array argument.
 */
function toArrayItems<T>(value: readonly T[] | null | undefined): readonly T[] | null;
function toArrayItems(value: unknown): readonly unknown[] | null;
function toArrayItems(value: unknown): readonly unknown[] | null {
    if (value == null) {
        return null;
    }
    if (!Array.isArray(value)) {
        throw new TypeError("Expected an array");
    }
    const items: readonly unknown[] = value;

    return items;
}

/**
 * Converts a `Map` or other iterable of pairs to hash-table entries. Rejects other values,
 * including plain objects, which `Array.from` would silently turn into empty tables.
 *
 * @param value The JavaScript value passed for a hash table argument.
 */
const toHashTableEntries = (value: unknown): [unknown, unknown][] | null => {
    if (value == null) {
        return null;
    }
    if (typeof value !== "object" || !(Symbol.iterator in value)) {
        throw new TypeError("Expected a Map or an iterable of [key, value] pairs");
    }

    return [...(value as Iterable<unknown>)].map((entry): [unknown, unknown] => {
        if (!Array.isArray(entry) || entry.length !== 2) {
            throw new TypeError("Expected [key, value] tuple in GHashTable");
        }
        return [entry[0], entry[1]];
    });
};

export { toArrayItems, toHashTableEntries };
