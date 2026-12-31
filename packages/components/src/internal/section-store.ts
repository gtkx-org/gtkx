import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import type { ItemKey } from "../types.js";
import type { Change } from "./announcer.js";
import {
    boundedSplices,
    findLeavingRows,
    findRowsAddedFirst,
    indexKeys,
    insertRows,
    type KeyedRows,
    type KeyedSplice,
    keyedSplices,
} from "./keyed-splice.js";

type SectionList<S> = KeyedRows & {
    sections: readonly S[];
};

type SectionStore<S> = {
    store: Gio.ListStore;
    getModel: (section: S) => GObject.Object;
    getObject: (section: S) => GObject.Object | null;
    getSize: (section: S) => number;
    sync: (index: number, change: Change) => void;
    empty: (section: S, change: Change) => void;
    renew: (index: number) => S;
};

function findSection<S>({ sections, positions }: SectionList<S>, key: ItemKey): S | undefined {
    const position = positions.get(key);

    return position === undefined ? undefined : sections[position];
}

function withLeavingSections<S>(
    previous: SectionList<S>,
    next: SectionList<S>,
    isShown: (section: S) => boolean,
): SectionList<S> {
    const leaving = findLeavingRows(keyedSplices(previous, next, false), previous, next, (key) => {
        const section = findSection(previous, key);

        return section !== undefined && isShown(section);
    });

    return {
        sections: insertRows(leaving, previous.sections, next.sections),
        ...indexKeys(insertRows(leaving, previous.keys, next.keys)),
    };
}

function shiftRows(change: Change, start: number): Change {
    return {
        ...change,
        announce: (rows, splice) => {
            change.announce({ ...rows, start: start + rows.start }, splice);
        },
    };
}

function removeLeavingSections(
    store: Gio.ListStore,
    keys: readonly ItemKey[],
    next: KeyedRows,
    { later }: Change,
): void {
    for (const [index, key] of [...keys.entries()].toReversed()) {
        if (!next.positions.has(key)) {
            later(() => {
                store.splice(index, 1, []);
            });
        }
    }
}

function spliceSections<S>(
    previous: SectionList<S>,
    next: SectionList<S>,
    change: Change,
    { store, getModel, getObject, getSize, sync, empty, renew }: SectionStore<S>,
): void {
    const { keys, positions, sections } = withLeavingSections(previous, next, (section) => {
        const object = getObject(section);

        return object !== null && change.isShown(object);
    });

    const shown = [...sections];
    const countRows = (counted: readonly S[]) => counted.reduce((rows, section) => rows + getSize(section), 0);
    const addedSections = ({ start, added }: KeyedSplice) => shown.slice(start, start + added);
    const addedRows = (splice: KeyedSplice) => countRows(addedSections(splice));
    const splices = boundedSplices(keyedSplices(previous, { keys, positions }, false), addedRows, 1);
    const findIndex = (position: number) => next.positions.get(keys[position] as ItemKey);
    let position = 0;
    let start = 0;

    const syncUntil = (end: number) => {
        for (const section of shown.slice(position, end)) {
            const index = findIndex(position);

            if (index === undefined) {
                empty(section, shiftRows(change, start));
            } else {
                sync(index, shiftRows(change, start));
            }

            start += getSize(section);
            position += 1;
        }
    };

    removeLeavingSections(store, keys, next, change);

    for (const row of findRowsAddedFirst(splices, previous, { keys, positions })) {
        shown[row] = renew(findIndex(row) as number);
    }

    for (const splice of splices) {
        syncUntil(splice.start);
        const { previousStart } = splice;
        const removed = countRows(previous.sections.slice(previousStart, previousStart + splice.removed));
        const added = addedRows(splice);

        change.announce({ start, removed, added }, () => {
            store.splice(splice.start, splice.removed, addedSections(splice).map(getModel));
        });

        start += added;
        position += splice.added;
    }

    syncUntil(shown.length);
    position = 0;
    start = 0;
    syncUntil(shown.length);
}

export { findSection, type SectionList, spliceSections };
