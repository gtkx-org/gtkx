import * as GObject from "@gtkx/gi/gobject";
import { getHandle, type NativeHandle, resolveFunction, t } from "@gtkx/runtime/internal";

const setDataFull = t.bind(
    "libgobject-2.0.so.0",
    "g_object_set_data_full",
    [t.object(), t.string(), t.object("full"), t.buffer],
    t.void,
);

const unref = resolveFunction("libgobject-2.0.so.0", "g_object_unref");

function forceGC(): void {
    if (!globalThis.gc) {
        throw new Error("global.gc is not available. Run tests with --expose-gc flag.");
    }

    globalThis.gc();
}

async function gcUntil(isSatisfied: () => boolean, maxRounds = 100): Promise<void> {
    for (let round = 0; round < maxRounds; round++) {
        if (isSatisfied()) {
            return;
        }

        await new Promise((resolve) => setImmediate(resolve));
        forceGC();
        await new Promise((resolve) => setImmediate(resolve));
    }
}

function finalizationWitness(object: GObject.Object): NativeHandle {
    const witness = getHandle(new GObject.Object());
    setDataFull(getHandle(object), "gtkx-test-finalization-witness", witness, unref);

    return witness;
}

export { finalizationWitness, gcUntil };
