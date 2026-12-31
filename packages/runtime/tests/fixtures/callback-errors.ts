import { t } from "@gtkx/runtime/internal";

const glib = "libglib-2.0.so.0";
const gobject = "libgobject-2.0.so.0";
const mode = process.argv[2];

const runNestedLoop = (): void => {
    const callback = t.callback([t.buffer], t.boolean, { hasUserData: true, hasDestroy: true, userDataIndex: 0 });
    const addTimeout = t.bind(glib, "g_timeout_add_full", [t.int32, t.uint32, callback], t.uint32);
    const newLoop = t.bind(glib, "g_main_loop_new", [t.buffer, t.boolean], t.buffer);
    const loop = newLoop(null, false);

    addTimeout(0, 1, () => {
        process.stdout.write("throws\n");
        throw new Error("the callback failed");
    });

    addTimeout(0, 100, () => {
        process.stdout.write("quits\n");
        t.bind(glib, "g_main_loop_quit", [t.buffer], t.void)(loop);

        return false;
    });

    t.bind(glib, "g_main_loop_run", [t.buffer], t.void)(loop);
    process.stdout.write("returned\n");
    process.exit();
};

const endAfterThrowing = (): void => {
    const callback = t.callback([t.buffer, t.buffer], t.void, { hasUserData: true, userDataIndex: 0, scope: "async" });
    const watch = t.bind(gobject, "g_object_weak_ref", [t.object(), callback], t.void);
    const newObject = t.bind(gobject, "g_object_new", [t.biguint64, t.buffer], t.object("full"));
    const object = newObject(80n, null);

    let hasThrown = false;

    const notify = (): void => {
        if (hasThrown) {
            process.kill(process.pid, "SIGKILL");
        }

        hasThrown = true;
        throw new Error("the callback failed");
    };

    watch(object, notify);
    watch(object, notify);
    t.bind(gobject, "g_object_run_dispose", [t.object()], t.void)(object);
};

if (mode === "listener") {
    process.on("uncaughtException", () => process.stdout.write("reported\n"));
}

if (mode === "ended") {
    endAfterThrowing();
} else {
    runNestedLoop();
}
