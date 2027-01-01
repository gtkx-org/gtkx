import type { SignalHandlerId } from "@gtkx/runtime";
import * as GObject from "@gtkx/gi/gobject";
import { findNativeSignalHandler, getHandle } from "@gtkx/runtime/internal";

const HANDLER_MATCH = GObject.SignalMatchType.ID | GObject.SignalMatchType.UNBLOCKED;

const blockSignals = (
    object: GObject.Object,
    type: typeof GObject.Object,
    names: readonly string[],
    before?: SignalHandlerId,
): (() => void) => {
    const blocked: SignalHandlerId[] = [];

    for (const name of names) {
        const signal = { id: GObject.signalLookup(name, type), detail: 0 };
        const findHandler = () => findNativeSignalHandler(getHandle(object), HANDLER_MATCH, signal, null);

        for (let id = findHandler(); id !== 0n && id !== before; id = findHandler()) {
            GObject.signalHandlerBlock(object, id);
            blocked.push(id);
        }
    }

    return () => {
        for (const id of blocked) {
            GObject.signalHandlerUnblock(object, id);
        }
    };
};

export { blockSignals };
