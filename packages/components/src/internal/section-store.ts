import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import type { ItemKey } from "../types.js";
import type { Announce } from "./announcer.js";
import { boundedSplices, type KeyedSplice, keyedSplices } from "./keyed-splice.js";

type SectionList<S> = {
    sections: readonly S[];
    keys: readonly ItemKey[];
    positions: ReadonlyMap<ItemKey, number>;
};

type SectionRows<S> = {
    getModel: (section: S) => GObject.Object;
    getSize: (section: S) => number;
    /** Splices the latest rows into the section at `index`, unless it holds them. */
    sync: (index: number, announce: Announce) => void;
};

function findSection<S>({ sections, positions }: SectionList<S>, key: ItemKey): S | undefined {
    const position = positions.get(key);

    return position === undefined ? undefined : sections[position];
}

/**
 * Splices the models of the sections into the store by key, and the latest rows into the sections that stay, from the
 * first row to the last, so that `announce` can join the changes of neighboring sections. A section that moves takes
 * its latest rows once it is in place.
 */
function spliceSections<S>(
    store: Gio.ListStore,
    previous: SectionList<S>,
    next: SectionList<S>,
    announce: Announce,
    { getModel, getSize, sync }: SectionRows<S>,
): void {
    const countRows = (sections: readonly S[]) => sections.reduce((rows, section) => rows + getSize(section), 0);
    const addedSections = ({ start, added }: KeyedSplice) => next.sections.slice(start, start + added);
    const addedRows = (splice: KeyedSplice) => countRows(addedSections(splice));
    const splices = keyedSplices(previous.keys, next.keys, previous.positions, next.positions, false);
    let index = 0;
    let start = 0;

    const syncUntil = (end: number) => {
        for (const section of next.sections.slice(index, end)) {
            sync(index, (rows, splice) => {
                announce({ ...rows, start: start + rows.start }, splice);
            });
            start += getSize(section);
            index += 1;
        }
    };

    for (const splice of boundedSplices(splices, addedRows, 1)) {
        syncUntil(splice.start);
        const { previousStart } = splice;
        const removed = countRows(previous.sections.slice(previousStart, previousStart + splice.removed));
        const added = addedRows(splice);
        announce({ start, removed, added }, () => {
            store.splice(splice.start, splice.removed, addedSections(splice).map(getModel));
        });
        start += added;
        index += splice.added;
    }

    syncUntil(next.sections.length);
    index = 0;
    start = 0;
    syncUntil(next.sections.length);
}

export { findSection, type SectionList, spliceSections };
