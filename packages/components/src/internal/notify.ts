import * as GObject from "@gtkx/gi/gobject";
import { toClosure, wrapHandle } from "@gtkx/runtime/internal";

/** The most connections that GLib gives one closure. */
const MAX_CONNECTIONS = 255;

const handlers: WeakMap<GObject.Object, () => void> = new WeakMap();
const shared = { closure: createClosure(), connections: 0 };

function createClosure(): GObject.Closure {
    return wrapHandle(
        toClosure((object: GObject.Object) => {
            handlers.get(object)?.();
        }),
        GObject.Closure,
    );
}

function connect(object: GObject.Object, signal: string): void {
    if (shared.connections === MAX_CONNECTIONS) {
        shared.closure = createClosure();
        shared.connections = 0;
    }

    shared.connections += 1;
    GObject.signalConnectClosure(object, signal, shared.closure, false);
}

/**
 * Runs `handler` on each change of a property, for as long as the object lives or until it gets another handler. An
 * object has one handler, always for the same property. The handlers share closures: a list has a handler for each of
 * its many cells, and a closure takes far more memory than a handler.
 */
function onNotify(object: GObject.Object, property: string, handler: () => void): void {
    if (!handlers.has(object)) {
        connect(object, `notify::${property}`);
    }

    handlers.set(object, handler);
}

export { onNotify };
