import type { ItemKey } from "../types.js";

const LENGTH_SEPARATOR = "\u{1}";

const encodePart = (value: string): string => `${String(value.length)}${LENGTH_SEPARATOR}${value}`;
const joinParts = (values: readonly string[]): string => values.map(encodePart).join("");

const occurrenceKey = (key: ItemKey, occurrence: number): ItemKey =>
    occurrence === 0 && !String(key).includes(LENGTH_SEPARATOR)
        ? key
        : joinParts([String(occurrence), typeof key, String(key)]);

function pairKeys(keys: readonly ItemKey[]): ItemKey[] {
    const counts: Map<ItemKey, number> = new Map();

    return keys.map((key) => {
        const occurrence = counts.get(key) ?? 0;
        counts.set(key, occurrence + 1);

        return occurrenceKey(key, occurrence);
    });
}

const isSameList = (previous: readonly string[], next: readonly string[]): boolean =>
    previous === next || (previous.length === next.length && previous.every((value, index) => value === next[index]));

export { isSameList, joinParts, occurrenceKey, pairKeys };
