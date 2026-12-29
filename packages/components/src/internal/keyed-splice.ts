import type { ItemKey } from "../types.js";

type Splice = {
    start: number;
    removed: number;
    added: number;
};

type KeyedSplice = Splice & {
    previousStart: number;
};

type SpliceRun = {
    span: KeyedSplice;
    splices: KeyedSplice[];
};

type Anchor = {
    cursor: number;
    previousCursor: number;
};

type AnchorLink = Anchor & {
    link: AnchorLink | null;
};

const SEARCH_LIMIT = 4096;

const positionFor = (positions: ReadonlyMap<ItemKey, number>, key: ItemKey | undefined): number =>
    key === undefined ? -1 : (positions.get(key) ?? -1);

function pushSplice(splices: KeyedSplice[], start: number, previousStart: number, end: number, previousEnd: number) {
    if (end > start || previousEnd > previousStart) {
        splices.push({ start, previousStart, removed: previousEnd - previousStart, added: end - start });
    }
}

function spanningAnchors(
    previous: readonly ItemKey[],
    next: readonly ItemKey[],
    previousPositions: ReadonlyMap<ItemKey, number>,
    positions: ReadonlyMap<ItemKey, number>,
    start: number,
    end: number,
    previousEnd: number,
): Anchor[] {
    const anchors: Anchor[] = [];
    let cursor = start;
    let previousCursor = start;
    let need = start;
    let previousNeed = start;

    while (cursor < end || previousCursor < previousEnd) {
        if (cursor === need && previousCursor === previousNeed) {
            if (cursor < end && previousCursor < previousEnd && next[cursor] === previous[previousCursor]) {
                anchors.push({ cursor, previousCursor });
                cursor += 1;
                previousCursor += 1;
                need = cursor;
                previousNeed = previousCursor;
                continue;
            }

            if (cursor < end && positionFor(previousPositions, next[cursor]) === -1) {
                need += 1;
            } else if (previousCursor < previousEnd) {
                previousNeed += 1;
            } else {
                need += 1;
            }
        }

        if (previousCursor < previousNeed) {
            need = Math.max(need, Math.min(positionFor(positions, previous[previousCursor]) + 1, end));
            previousCursor += 1;
        } else {
            previousNeed = Math.max(
                previousNeed,
                Math.min(positionFor(previousPositions, next[cursor]) + 1, previousEnd),
            );

            cursor += 1;
        }
    }

    return anchors;
}

function orderedAnchors(
    next: readonly ItemKey[],
    previousPositions: ReadonlyMap<ItemKey, number>,
    start: number,
    end: number,
): Anchor[] {
    const tails: AnchorLink[] = [];

    for (let cursor = start; cursor < end; cursor++) {
        const previousCursor = positionFor(previousPositions, next[cursor]);

        if (previousCursor === -1) {
            continue;
        }

        let low = 0;
        let high = tails.length;

        while (low < high) {
            const middle = (low + high) >>> 1;

            if ((tails[middle]?.previousCursor ?? previousCursor) < previousCursor) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }

        tails[low] = { cursor, previousCursor, link: tails[low - 1] ?? null };
    }

    const anchors: Anchor[] = [];

    for (let anchor = tails.at(-1) ?? null; anchor !== null; anchor = anchor.link) {
        anchors.push(anchor);
    }

    return anchors.reverse();
}

function keyedSplices(
    previous: readonly ItemKey[],
    next: readonly ItemKey[],
    previousPositions: ReadonlyMap<ItemKey, number>,
    positions: ReadonlyMap<ItemKey, number>,
    shouldSplitMoves: boolean,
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

    const anchors = shouldSplitMoves
        ? orderedAnchors(next, previousPositions, start, end)
        : spanningAnchors(previous, next, previousPositions, positions, start, end, previousEnd);

    const splices: KeyedSplice[] = [];
    let spliceStart = start;
    let splicePreviousStart = start;

    for (const { cursor, previousCursor } of anchors) {
        pushSplice(splices, spliceStart, splicePreviousStart, cursor, previousCursor);
        spliceStart = cursor + 1;
        splicePreviousStart = previousCursor + 1;
    }

    pushSplice(splices, spliceStart, splicePreviousStart, end, previousEnd);

    return splices;
}

function spanSplices(last: Splice, splice: Splice): Splice {
    const start = Math.min(last.start, splice.start);
    const rows = Math.max(last.start + last.added, splice.start + splice.removed) - start;

    return { start, removed: rows - last.added + last.removed, added: rows - splice.removed + splice.added };
}

function isNear(last: Splice, splice: Splice): boolean {
    const { added } = spanSplices(last, splice);

    return added - last.added - splice.added <= splice.removed + splice.added && added <= SEARCH_LIMIT;
}

function spliceRuns(splices: KeyedSplice[]): SpliceRun[] {
    const runs: SpliceRun[] = [];

    for (const splice of splices) {
        const last = runs.at(-1);

        if (last !== undefined && isNear(last.span, splice)) {
            last.span = { previousStart: last.span.previousStart, ...spanSplices(last.span, splice) };
            last.splices.push(splice);
        } else {
            runs.push({ span: splice, splices: [splice] });
        }
    }

    return runs;
}

function boundedSplices(
    splices: KeyedSplice[],
    addedRows: (splice: KeyedSplice) => number,
    blockSize: number,
): KeyedSplice[] {
    return splices.flatMap((splice) =>
        splice.removed === 0 || addedRows(splice) <= SEARCH_LIMIT ? [splice] : blocks(splice, blockSize),
    );
}

function blocks({ start, previousStart, removed, added }: KeyedSplice, size: number): KeyedSplice[] {
    return Array.from({ length: Math.ceil(Math.max(removed, added) / size) }, (_, block) => {
        const addedBefore = Math.min(block * size, added);
        const removedBefore = Math.min(block * size, removed);

        return {
            start: start + addedBefore,
            previousStart: previousStart + removedBefore,
            removed: Math.min(removed - removedBefore, size),
            added: Math.min(added - addedBefore, size),
        };
    });
}

export { boundedSplices, isNear, keyedSplices, SEARCH_LIMIT, spanSplices, spliceRuns, type KeyedSplice, type Splice };
