/**
 * Run by Bun and Deno from `smoke-bun-deno.ts`: dispatches an idle and a timeout source, then an
 * idle a JavaScript timer attaches while GLib waits, prints their order and exits on its own.
 */
import { quit } from "@gtkx/runtime";
import { keepAlive, t } from "@gtkx/runtime/internal";

const callback = t.callback([t.buffer], t.boolean, { hasUserData: true, hasDestroy: true, userDataIndex: 0 });
const idle = t.bind("libglib-2.0.so.0", "g_idle_add_full", [t.int32, callback], t.uint32);
const timeout = t.bind("libglib-2.0.so.0", "g_timeout_add_full", [t.int32, t.uint32, callback], t.uint32);
const events: string[] = [];
const watchdog = setTimeout(() => {
    throw new Error(`GLib stopped dispatching after: ${events.join(", ")}`);
}, 10_000);

keepAlive(true);
idle(0, () => {
    events.push("idle");
    return false;
});
timeout(0, 20, () => {
    events.push("timeout");
    setTimeout(() => {
        idle(0, () => {
            events.push("late idle");
            clearTimeout(watchdog);
            keepAlive(false);
            quit();
            process.stdout.write(`${events.join(",")}\n`);
            return false;
        });
    }, 50);
    return false;
});
