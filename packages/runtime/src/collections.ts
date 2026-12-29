const toHashTableEntries = (value: unknown): [unknown, unknown][] | null =>
    value == null ? null : [...(value as Iterable<[unknown, unknown]>)];

export { toHashTableEntries };
