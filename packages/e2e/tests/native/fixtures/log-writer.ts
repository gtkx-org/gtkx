const GLib = await import("@gtkx/gi/glib");
const { quit } = await import("@gtkx/runtime");
const { t } = await import("@gtkx/runtime/internal");

const library = process.argv[2];
if (library === undefined) {
    throw new Error("The log writer fixture needs the path of its native library");
}

const logWarning = t.bind(library, "gtkx_log_warning", [t.string()], t.void);
const logFromThread = t.bind(library, "gtkx_log_from_thread", [t.string()], t.void);
const logReading = t.bind(library, "gtkx_log_reading", [t.buffer, t.string()], t.void);
const logAtExit = t.bind(library, "gtkx_log_at_exit", [t.string()], t.void);
const decoder = new TextDecoder();
const written: string[] = [];
const record = (_logLevel: number, fields: Record<string, Uint8Array | null>) => {
    written.push(decoder.decode(fields.MESSAGE ?? new Uint8Array()));
    return written.length === 1 ? GLib.LogWriterOutput.UNHANDLED : GLib.LogWriterOutput.HANDLED;
};

GLib.logSetWriterFunc(record);
logWarning("passed on by the writer");
logWarning("kept by the writer");
logFromThread("logged on another thread");
logReading(new Uint8Array(8), "logged while a call reads a typed array");
GLib.logSetWriterFunc(() => {
    throw new Error("The writer failed");
});
try {
    logWarning("thrown on by the writer");
} catch {
    written.push("the call threw");
}
GLib.logSetWriterFunc(record);
logWarning("after the failure");
GLib.logSetWriterDefault();
logWarning("logged once the writer is removed");
logAtExit("logged once the application has quit");
process.stdout.write(`${JSON.stringify(written)}\n`);
quit();
