import type * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { isDeepEqual } from "@gtkx/utils";
import type { ItemObject } from "../list-model.js";
import { canJoin, joinSplices, type Splice, spanSplices } from "./keyed-splice.js";
import { keepingListFocus, leaveRemovedRows, type RowKeeper } from "./list-focus.js";
import { assignValue, findShownObjects, notifyValues } from "./shown-rows.js";

type Announce = (rows: Splice, splice: () => void) => void;

type RenewedRow = {
    object: ItemObject;
    value: unknown;
    findPosition: () => number | undefined;
};

type PlacedRow = {
    object: ItemObject;
    value: unknown;
    position: number;
};

type Change = {
    announce: Announce;
    renew: (model: Gio.ListModel, rows: readonly RenewedRow[], announce: Announce) => void;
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
    renew: announceValues,
    later: (splice) => {
        splice();
    },
    isShown: () => false,
};

function announceValues(model: Gio.ListModel, rows: readonly RenewedRow[], announce: Announce): void {
    const placed: PlacedRow[] = [];

    for (const { object, value, findPosition } of rows) {
        const position = isDeepEqual(object.value, value) ? undefined : findPosition();

        if (position === undefined) {
            assignValue(object, value);
        } else {
            placed.push({ object, value, position });
        }
    }

    placed.sort((a, b) => a.position - b.position);
    let next = 0;

    const assignUntil = (end: number): void => {
        for (let row = placed[next]; row !== undefined && row.position < end; row = placed[next]) {
            assignValue(row.object, row.value);
            next += 1;
        }
    };

    const splices = placed.map(({ position }) => ({
        start: position,
        previousStart: position,
        removed: 1,
        added: 1,
    }));

    for (const { span } of joinSplices(splices)) {
        const { start, removed, added } = span;

        announce(span, () => {
            assignUntil(start + added);
            model.itemsChanged(start, removed, added);
        });
    }

    notifyValues(new Set(rows.map(({ object }) => object)));
}

function createAnnouncer(model: Gio.ListModel): Announcer {
    const announcer: Announcer = { model: new WeakRef(model), pending: null, isHolding: false };

    model.connect("items-changed", (start, removed, added) => {
        const joined = announcer.isHolding ? announcer.model.deref() : undefined;

        if (joined !== undefined) {
            const splice = { start, removed, added };
            GObject.signalStopEmissionByName(joined, "items-changed");
            announcer.pending = announcer.pending === null ? splice : spanSplices(announcer.pending, splice);
        } else {
            leaveRemovedRows();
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

function announcingSplices(announcer: Announcer, change: (change: Change) => void, keeper?: RowKeeper): void {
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
                renew: announceValues,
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
    }, keeper);
}

export {
    type Announce,
    announcingSplices,
    type Announcer,
    type Change,
    changingRows,
    createAnnouncer,
    IMMEDIATELY,
    type RenewedRow,
};
