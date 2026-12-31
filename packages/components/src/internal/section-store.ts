import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import type { ItemKey } from "../types.js";
import type { Announce } from "./announcer.js";
import { boundedSplices, findRowsAddedFirst, type KeyedRows, type KeyedSplice, keyedSplices } from "./keyed-splice.js";

type SectionList<S> = KeyedRows & {
    sections: readonly S[];
};

type SectionStore<S> = {
    store: Gio.ListStore;
    getModel: (section: S) => GObject.Object;
    getSize: (section: S) => number;
    sync: (index: number, announce: Announce) => void;
    renew: (index: number) => void;
};

function findSection<S>({ sections, positions }: SectionList<S>, key: ItemKey): S | undefined {
    const position = positions.get(key);

    return position === undefined ? undefined : sections[position];
}

function spliceSections<S>(
    previous: SectionList<S>,
    next: SectionList<S>,
    announce: Announce,
    { store, getModel, getSize, sync, renew }: SectionStore<S>,
): void {
    const countRows = (sections: readonly S[]) => sections.reduce((rows, section) => rows + getSize(section), 0);
    const addedSections = ({ start, added }: KeyedSplice) => next.sections.slice(start, start + added);
    const addedRows = (splice: KeyedSplice) => countRows(addedSections(splice));
    const splices = boundedSplices(keyedSplices(previous, next, false), addedRows, 1);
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

    for (const section of findRowsAddedFirst(splices, previous, next)) {
        renew(section);
    }

    for (const splice of splices) {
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
