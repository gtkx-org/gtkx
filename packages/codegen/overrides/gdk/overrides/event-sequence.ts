import { registerSharedWrapper, t } from "@gtkx/runtime/internal";
import { EventSequence } from "../gdk.js";

const copySequence = t.bind(
    "libgobject-2.0.so.0",
    "g_boxed_copy",
    [
        t.biguint64,
        t.boxed("GdkEventSequence", {
            ownership: "borrowed",
            sharedLibrary: "libgtk-4.so.1",
            getTypeFnName: "gdk_event_sequence_get_type",
        }),
    ],
    t.biguint64,
);

registerSharedWrapper(EventSequence, (sequence) => copySequence(EventSequence.prototype.__type__, sequence) as bigint);
