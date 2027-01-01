const GLib = await import("@gtkx/gi/glib");

try {
    GLib.fileGetContents("/missing");
} catch (error) {
    process.send?.(error);
}
