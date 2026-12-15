const GLib = await import("@gtkx/gi/glib");
const { quit } = await import("@gtkx/runtime");
const { t } = await import("@gtkx/runtime/internal");

const library = process.argv[2];
if (library === undefined) {
    throw new Error("The log handler fixture needs the path of its native library");
}

const startLog = t.bind(library, "gtkx_foreign_log_start", [t.string()], t.buffer);
const joinLog = t.bind(library, "gtkx_foreign_log_join", [t.buffer], t.void);
let calls = 0;

GLib.logSetHandler("GtkxForeignLog", GLib.LogLevelFlags.LEVEL_WARNING, () => {
    calls++;
});
joinLog(startLog("logged on another thread while the main thread waits for it"));
process.stdout.write(`${JSON.stringify({ calls })}\n`);
quit();
