import * as GObject from "@gtkx/gi/gobject";
import { t } from "@gtkx/runtime/internal";

/** Acts on every handler of a signal of an instance, GTK's own included. */
type HandlerAction = (instance: GObject.Object, signalId: number) => void;

const bindHandlerMatch = (symbol: string): HandlerAction => {
    const uint = { type: t.uint32 };
    const unmatched = { type: t.buffer };
    const match = t.fn("libgobject-2.0.so.0", symbol, {
        args: [{ type: t.object("borrowed") }, uint, uint, uint, unmatched, unmatched, unmatched],
        returns: t.uint32,
    });

    return (instance, signalId) => {
        match(instance, GObject.SignalMatchType.ID, signalId, 0, null, null, null);
    };
};

const blockHandlers: HandlerAction = bindHandlerMatch("g_signal_handlers_block_matched");
const unblockHandlers: HandlerAction = bindHandlerMatch("g_signal_handlers_unblock_matched");

export { blockHandlers, unblockHandlers };
