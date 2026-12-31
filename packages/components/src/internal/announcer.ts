import type * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { canJoin, joinSplices, type Splice, spanSplices } from "./keyed-splice.js";
import { keepingListFocus } from "./list-focus.js";
import { findShownObjects } from "./shown-rows.js";

type Announce = (rows: Splice, splice: () => void) => void;

type Change = {
    announce: Announce;
    later: (splice: () => void) => void;
    isShown: (object: GObject.Object) => boolean;
};

type Announcer = {
    model: WeakRef<Gio.ListModel>;
    pending: Splice | null;
    isHolding: boolean;
};

const IMMEDIATELY: Change = {
    announce: (_rows, splice) => {
        splice();
    },
    later: (splice) => {
        splice();
    },
    isShown: () => false,
};

function createAnnouncer(model: Gio.ListModel): Announcer {
    const announcer: Announcer = { model: new WeakRef(model), pending: null, isHolding: false };

    model.connect("items-changed", (start, removed, added) => {
        const joined = announcer.isHolding ? announcer.model.deref() : undefined;

        if (joined !== undefined) {
            const splice = { start, removed, added };
            GObject.signalStopEmissionByName(joined, "items-changed");
            announcer.pending = announcer.pending === null ? splice : spanSplices(announcer.pending, splice);
        }
    });

    return announcer;
}

function announcePending(announcer: Announcer): void {
    const { model, pending } = announcer;
    announcer.pending = null;

    if (pending !== null) {
        model.deref()?.itemsChanged(pending.start, pending.removed, pending.added);
    }
}

function createShownTest(): Change["isShown"] {
    let shown: ReadonlySet<GObject.Object> | null = null;

    return (object) => {
        shown ??= findShownObjects();

        return shown.has(object);
    };
}

function changingRows(change: (change: Change) => void): void {
    keepingListFocus(() => {
        change({ ...IMMEDIATELY, isShown: createShownTest() });
    });
}

function announcingSplices(announcer: Announcer, change: (change: Change) => void): void {
    const lateSplices: (() => void)[] = [];
    let announced = 0;

    keepingListFocus(() => {
        try {
            change({
                announce: (rows, splice) => {
                    if (announcer.pending !== null && !canJoin(announcer.pending, rows, announced)) {
                        announcePending(announcer);
                        announced += 1;
                    }

                    announcer.isHolding = true;
                    splice();
                    announcer.isHolding = false;
                },
                later: (splice) => {
                    lateSplices.push(splice);
                },
                isShown: createShownTest(),
            });
        } finally {
            announcePending(announcer);
        }

        for (const splice of lateSplices) {
            splice();
        }
    });
}

function announceValues(model: Gio.ListModel, positions: number[]): void {
    const rows = positions
        .toSorted((a, b) => a - b)
        .map((start) => ({ start, previousStart: start, removed: 1, added: 1 }));

    for (const { start, removed, added } of joinSplices(rows)) {
        model.itemsChanged(start, removed, added);
    }
}

export {
    type Announce,
    announceValues,
    announcingSplices,
    type Announcer,
    type Change,
    changingRows,
    createAnnouncer,
    IMMEDIATELY,
};
