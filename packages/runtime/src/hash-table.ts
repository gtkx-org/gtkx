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

    return [...(value as Iterable<unknown>)].map((entry): [unknown, unknown] => {
        if (!Array.isArray(entry) || entry.length !== 2) {
            throw new TypeError("Expected [key, value] tuple in GHashTable");
        }
        return [entry[0], entry[1]];
    });
};

export { toHashTableEntries };
