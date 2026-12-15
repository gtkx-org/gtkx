/**
 * Converts a `Map` or other iterable of pairs to hash-table entries, and `null` or `undefined` to `null`.
 *
 * @param value The JavaScript value passed for a hash table argument.
 */
const toHashTableEntries = (value: unknown): [unknown, unknown][] | null =>
    value == null ? null : [...(value as Iterable<[unknown, unknown]>)];

export { toHashTableEntries };
