/**
 * Run by Bun and Deno from `smoke-bun-deno.ts`: dispatches two idle sources, the first of which
 * queues a chain of microtasks that must run before the second, and a timeout source, then an idle
 * a JavaScript timer attaches while GLib waits. An idle source must then still run while a timeout
 * above idle priority calls JavaScript and a JavaScript task keeps the event loop busy. Prints the
 * events in order and exits on its own.
 */
import { quit } from "@gtkx/runtime";
import { keepAlive, t } from "@gtkx/runtime/internal";

const callback = t.callback([t.buffer], t.boolean, { hasUserData: true, hasDestroy: true, userDataIndex: 0 });
const idle = t.bind("libglib-2.0.so.0", "g_idle_add_full", [t.int32, callback], t.uint32);
const timeout = t.bind("libglib-2.0.so.0", "g_timeout_add_full", [t.int32, t.uint32, callback], t.uint32);
const remove = t.bind("libglib-2.0.so.0", "g_source_remove", [t.uint32], t.boolean);
const events: string[] = [];
const watchdog = setTimeout(() => {
    throw new Error(`GLib stopped dispatching after: ${events.join(", ")}`);
}, 10_000);

const idleBehindRedraw = (): void => {
    let busy = true;
    const redraw = timeout(120, 10, () => true);
    const work = idle(200, () => {
        if (!events.includes("idle behind redraw")) events.push("idle behind redraw");
        return true;
    });
    const turn = (): void => {
        let now = performance.now();
        const end = now + 20;
        while (now < end) {
            now = performance.now();
        }
        if (busy) setImmediate(turn);
    };
    setImmediate(turn);
    setTimeout(() => {
        busy = false;
        remove(redraw);
        remove(work);
        clearTimeout(watchdog);
        keepAlive(false);
        quit();
        process.stdout.write(`${events.join(",")}\n`);
    }, 600);
};

keepAlive(true);
idle(-100, () => {
    events.push("idle");
    queueMicrotask(() => {
        events.push("microtask");
        queueMicrotask(() => events.push("chained microtask"));
    });
    return false;
});
idle(0, () => {
    events.push("next idle");
    return false;
});
timeout(0, 20, () => {
    events.push("timeout");
    setTimeout(() => {
        idle(0, () => {
            events.push("late idle");
            idleBehindRedraw();
            return false;
        });
    }, 50);
    return false;
});
