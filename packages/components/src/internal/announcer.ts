import type * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { isNear, type Splice, spanSplices } from "./keyed-splice.js";
import { keepingListFocus } from "./list-focus.js";

/** Runs `splice`, which changes the rows that `rows` describes, and announces it with the splices close to it. */
type Announce = (rows: Splice, splice: () => void) => void;

type Announcer = {
    model: WeakRef<Gio.ListModel>;
    /** The rows that changed and that the model has not announced yet. */
    pending: Splice | null;
    isHolding: boolean;
};

/**
 * Creates the announcer of a model that joins the rows of other models, such as sections or the branches of a tree.
 * Each of those models announces its own splices, and GTK fills the view with rows after every announcement, so the
 * announcer holds them back and announces splices close to each other as one. The rows between them stay in their
 * models, so they keep their objects, tree rows and expansion.
 *
 * Call it before anything else connects to the model. The handler reaches the model only weakly: a strong reference
 * would keep the model alive after the component unmounts.
 */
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

/**
 * Runs `change`, which splices the models behind the announcer's model through the function it is given, best from the
 * first row to the last. Until `change` returns, the views can lack the latest splices, so it must not reach them. The
 * splices made before an error, such as that of a repeated key, are announced too: GTK stops the process when a view
 * lets go of a model that holds other rows than it announced.
 */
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

/** Leaves each splice to the model that announces it. */
const spliceNow: Announce = (_rows, splice) => {
    splice();
};

export { type Announce, announcingSplices, type Announcer, createAnnouncer, spliceNow };
