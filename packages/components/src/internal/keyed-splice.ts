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

type KeyedRows = {
    keys: readonly ItemKey[];
    positions: ReadonlyMap<ItemKey, number>;
};

type Cursors = {
    cursor: number;
    previousCursor: number;
};

type AnchorLink = Cursors & {
    link: AnchorLink | null;
};

const SEARCH_LIMIT = 4096;

const positionFor = (positions: ReadonlyMap<ItemKey, number>, key: ItemKey | undefined): number =>
    key === undefined ? -1 : (positions.get(key) ?? -1);

function pushSplice(splices: KeyedSplice[], start: Cursors, end: Cursors) {
    const removed = end.previousCursor - start.previousCursor;
    const added = end.cursor - start.cursor;

    if (added > 0 || removed > 0) {
        splices.push({ start: start.cursor, previousStart: start.previousCursor, removed, added });
    }
}

function getNextCursors({ cursor, previousCursor }: Cursors): Cursors {
    return { cursor: cursor + 1, previousCursor: previousCursor + 1 };
}

function findStretchEnd(previous: KeyedRows, next: KeyedRows, start: Cursors, end: Cursors): Cursors {
    let { cursor, previousCursor } = start;
    let need = cursor;
    let previousNeed = previousCursor;
    const isAdded = cursor < end.cursor && positionFor(previous.positions, next.keys[cursor]) === -1;

    if (isAdded || previousCursor === end.previousCursor) {
        need += 1;
    } else {
        previousNeed += 1;
    }

    while (cursor < need || previousCursor < previousNeed) {
        if (previousCursor < previousNeed) {
            const position = positionFor(next.positions, previous.keys[previousCursor]);
            need = Math.max(need, Math.min(position + 1, end.cursor));
            previousCursor += 1;
        } else {
            const previousPosition = positionFor(previous.positions, next.keys[cursor]);
            previousNeed = Math.max(previousNeed, Math.min(previousPosition + 1, end.previousCursor));
            cursor += 1;
        }
    }

    return { cursor, previousCursor };
}

function spanningAnchors(previous: KeyedRows, next: KeyedRows, start: Cursors, end: Cursors): Cursors[] {
    const anchors: Cursors[] = [];
    let current = start;

    while (current.cursor < end.cursor || current.previousCursor < end.previousCursor) {
        const { cursor, previousCursor } = current;
        const isWithinBoth = cursor < end.cursor && previousCursor < end.previousCursor;

        if (isWithinBoth && next.keys[cursor] === previous.keys[previousCursor]) {
            anchors.push(current);
            current = getNextCursors(current);
        } else {
            current = findStretchEnd(previous, next, current, end);
        }
    }

    return anchors;
}

function findTailPosition(tails: readonly AnchorLink[], previousCursor: number): number {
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

    return low;
}

function orderedAnchors(previous: KeyedRows, next: KeyedRows, start: Cursors, end: Cursors): Cursors[] {
    const tails: AnchorLink[] = [];

    for (let { cursor } = start; cursor < end.cursor; cursor++) {
        const previousCursor = positionFor(previous.positions, next.keys[cursor]);

        if (previousCursor !== -1) {
            const position = findTailPosition(tails, previousCursor);
            tails[position] = { cursor, previousCursor, link: tails[position - 1] ?? null };
        }
    }

    const anchors: Cursors[] = [];

    for (let anchor = tails.at(-1) ?? null; anchor !== null; anchor = anchor.link) {
        anchors.push(anchor);
    }

    return anchors.reverse();
}

function keyedSplices(previous: KeyedRows, next: KeyedRows, shouldSplitMoves: boolean): KeyedSplice[] {
    const { length } = next.keys;
    const { length: previousLength } = previous.keys;
    const overlap = Math.min(previousLength, length);
    let first = 0;

    while (first < overlap && previous.keys[first] === next.keys[first]) {
        first += 1;
    }

    let shared = 0;

    while (shared < overlap - first && previous.keys[previousLength - 1 - shared] === next.keys[length - 1 - shared]) {
        shared += 1;
    }

    let start: Cursors = { cursor: first, previousCursor: first };
    const end: Cursors = { cursor: length - shared, previousCursor: previousLength - shared };
    const findAnchors = shouldSplitMoves ? orderedAnchors : spanningAnchors;
    const splices: KeyedSplice[] = [];

    for (const anchor of findAnchors(previous, next, start, end)) {
        pushSplice(splices, start, anchor);
        start = getNextCursors(anchor);
    }

    pushSplice(splices, start, end);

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

export {
    boundedSplices,
    isNear,
    type KeyedRows,
    keyedSplices,
    SEARCH_LIMIT,
    spanSplices,
    spliceRuns,
    type KeyedSplice,
    type Splice,
};
