import * as GObject from "@gtkx/gi/gobject";
import { toClosure, wrapHandle } from "@gtkx/runtime/internal";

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

function onNotify(object: GObject.Object, property: string, handler: () => void): void {
    if (!handlers.has(object)) {
        connect(object, `notify::${property}`);
    }

    handlers.set(object, handler);
}

export { onNotify };
