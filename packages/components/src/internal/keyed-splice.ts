import type { ItemKey } from "../types.js";

/** Rows removed and added at `start`, a position in the rows as the splices before it left them. */
type Splice = {
    start: number;
    removed: number;
    added: number;
};

type KeyedSplice = Splice & {
    previousStart: number;
};

/** The splices that one emission announces, and the one splice that spans them. */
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

/**
 * The most rows one emission adds while it removes rows. When an emission removes the focused, selected or first
 * visible row, GTK reads every row it adds to find that row again, through a call into JavaScript per row.
 */
const SEARCH_LIMIT = 4096;

const positionFor = (positions: ReadonlyMap<ItemKey, number>, key: ItemKey | undefined): number =>
    key === undefined ? -1 : (positions.get(key) ?? -1);

function pushSplice(splices: KeyedSplice[], start: number, previousStart: number, end: number, previousEnd: number) {
    if (end > start || previousEnd > previousStart) {
        splices.push({ start, previousStart, removed: previousEnd - previousStart, added: end - start });
    }
}

/**
 * The keys between `start` and the ends that stay where they are, so that every key that moves is removed and added in
 * one splice: a key stays only at a cut where every key on its left is matched on its left in both arrays.
 */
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

/** The longest run of keys between `start` and `end` that kept their relative order, which therefore stay in place. */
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

/**
 * The `items-changed` emissions that turn `previous` into `next`, left to right: one for each stretch between the keys
 * that stay where they are. A splice's `start` is its position once the splices before it are applied, which is its
 * position in `next`.
 *
 * GTK finds a removed row among the rows added in the same emission, and keeps its widget, focus and selection, so by
 * default every key that moves is removed and added in one splice, which spans the rows the key crosses. With
 * `shouldSplitMoves`, the longest run of keys that kept their order stays, and a key that moves is removed in one
 * splice and added in another, so the rows it crosses are not spliced: a `Gtk.TreeListModel` creates a new row for
 * every item a splice adds, so a spanning splice would keep nothing there and collapse the rows it crosses.
 */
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

/** The one splice that does what `last` does and then `splice`, and that adds the rows between them again. */
function spanSplices(last: Splice, splice: Splice): Splice {
    const start = Math.min(last.start, splice.start);
    const rows = Math.max(last.start + last.added, splice.start + splice.removed) - start;

    return { start, removed: rows - last.added + last.removed, added: rows - splice.removed + splice.added };
}

/**
 * Whether one emission should announce `splice` with `last`: when the rows kept between them are no more than the rows
 * `splice` changes, up to {@link SEARCH_LIMIT} added rows. GTK fills the view with rows after every emission, so
 * splices close to each other would bind rows that the next one takes away again. The kept rows are removed and added
 * in one emission, as moved rows are, and keep their list item, focus and selection.
 */
function isNear(last: Splice, splice: Splice): boolean {
    const { added } = spanSplices(last, splice);

    return added - last.added - splice.added <= splice.removed + splice.added && added <= SEARCH_LIMIT;
}

/** Groups the splices, left to right, that {@link isNear} finds close to each other. */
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

/**
 * Splits each splice that removes entries and adds more than {@link SEARCH_LIMIT} rows into blocks of `blockSize`
 * entries, each removed and added in one emission, so GTK reads the rows of at most the blocks that held a row it
 * tracks. A moved row keeps its list item, focus and selection only when it stays in its block; otherwise the focus
 * stays at its position, and so does the view.
 *
 * @param addedRows The rows a splice adds: its `added` when each entry is a row, and the rows of its sections when each
 * entry is a section.
 * @param blockSize The entries of a block: {@link SEARCH_LIMIT} rows, or one section.
 */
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
