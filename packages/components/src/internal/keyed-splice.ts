import type { ItemKey } from "../types.js";

type KeyedSplice = {
    start: number;
    previousStart: number;
    removed: number;
    added: number;
};

const positionOf = (positions: ReadonlyMap<ItemKey, number>, key: ItemKey | undefined): number =>
    key === undefined ? -1 : (positions.get(key) ?? -1);

function pushSplice(splices: KeyedSplice[], start: number, previousStart: number, end: number, previousEnd: number) {
    if (end > start || previousEnd > previousStart) {
        splices.push({ start, previousStart, removed: previousEnd - previousStart, added: end - start });
    }
}

/**
 * The `items-changed` emissions that turn `previous` into `next`, left to right. GTK finds a removed row among the rows
 * added in the same emission, and keeps its widget, focus and selection, so every key that moves is removed and added
 * in one splice: a splice spans the rows a moved key crosses, and the keys between two splices stay where they are. A
 * splice's `start` is its position once the splices before it are applied, which is its position in `next`.
 */
function keyedSplices(
    previous: readonly ItemKey[],
    next: readonly ItemKey[],
    previousPositions: ReadonlyMap<ItemKey, number>,
    positions: ReadonlyMap<ItemKey, number>,
): KeyedSplice[] {
    const overlap = Math.min(previous.length, next.length);
    let start = 0;

    while (start < overlap && previous[start] === next[start]) {
        start += 1;
    }

    let shared = 0;

    while (shared < overlap - start && previous[previous.length - 1 - shared] === next[next.length - 1 - shared]) {
        shared += 1;
    }

    const end = next.length - shared;
    const previousEnd = previous.length - shared;
    const splices: KeyedSplice[] = [];
    let cursor = start;
    let previousCursor = start;
    let need = start;
    let previousNeed = start;
    let spliceStart = start;
    let splicePreviousStart = start;

    while (cursor < end || previousCursor < previousEnd) {
        if (cursor === need && previousCursor === previousNeed) {
            if (cursor < end && previousCursor < previousEnd && next[cursor] === previous[previousCursor]) {
                pushSplice(splices, spliceStart, splicePreviousStart, cursor, previousCursor);
                cursor += 1;
                previousCursor += 1;
                need = cursor;
                previousNeed = previousCursor;
                spliceStart = cursor;
                splicePreviousStart = previousCursor;
                continue;
            }

            if (cursor < end && positionOf(previousPositions, next[cursor]) === -1) {
                need += 1;
            } else if (previousCursor < previousEnd) {
                previousNeed += 1;
            } else {
                need += 1;
            }
        }

        if (previousCursor < previousNeed) {
            need = Math.max(need, Math.min(positionOf(positions, previous[previousCursor]) + 1, end));
            previousCursor += 1;
        } else {
            previousNeed = Math.max(
                previousNeed,
                Math.min(positionOf(previousPositions, next[cursor]) + 1, previousEnd),
            );
            cursor += 1;
        }
    }

    pushSplice(splices, spliceStart, splicePreviousStart, cursor, previousCursor);

    return splices;
}

export { keyedSplices, type KeyedSplice };
