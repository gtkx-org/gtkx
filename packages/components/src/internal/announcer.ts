import type * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { isNear, type Splice, spanSplices } from "./keyed-splice.js";
import { keepingListFocus } from "./list-focus.js";

type Announce = (rows: Splice, splice: () => void) => void;

type Announcer = {
    model: WeakRef<Gio.ListModel>;
    pending: Splice | null;
    isHolding: boolean;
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

function announcingSplices(announcer: Announcer, change: (announce: Announce) => void): void {
    keepingListFocus(() => {
        try {
            change((rows, splice) => {
                if (announcer.pending !== null && !isNear(announcer.pending, rows)) {
                    announcePending(announcer);
                }

                announcer.isHolding = true;
                splice();
                announcer.isHolding = false;
            });
        } finally {
            announcePending(announcer);
        }
    });
}

const spliceNow: Announce = (_rows, splice) => {
    splice();
};

export { type Announce, announcingSplices, type Announcer, createAnnouncer, spliceNow };
