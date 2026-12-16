import * as GObject from "@gtkx/gi/gobject";
import { keepAlive, quit } from "@gtkx/runtime";
import { getHandle, isNativeHandleAlive, t } from "@gtkx/runtime/internal";

keepAlive(true);
const isFloating = t.bind("libgobject-2.0.so.0", "g_object_is_floating", [t.object("borrowed")], t.boolean);
const collect = (globalThis as { gc?: () => void }).gc;

if (collect === undefined) {
    throw new Error("The fixture requires --expose-gc");
}

const failure = (action: () => unknown): string => {
    try {
        action();
    } catch (error) {
        return error instanceof Error ? error.constructor.name : typeof error;
    }
    throw new Error("Expected the call to throw");
};

const handle = (() => getHandle(new GObject.Object()))();

while (isNativeHandleAlive(handle)) {
    collect();
    await new Promise((resolve) => setImmediate(resolve));
}

const released = new GObject.Object();
const beforeQuit = failure(() => isFloating(handle));
quit();
const afterQuit = failure(() => isFloating(getHandle(released)));
process.stdout.write(JSON.stringify({ beforeQuit, afterQuit }));
