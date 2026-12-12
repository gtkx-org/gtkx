import * as GLib from "@gtkx/gi/glib";

const CRITICAL_DOMAINS = ["Adwaita", "Gtk", "Gdk", "GLib-GIO", "GLib-GObject"];

/** Runs `run` and returns the criticals libadwaita, GTK, GDK, GIO and GObject log while it runs. */
const collectCriticals = async (run: () => void | Promise<void>): Promise<string[]> => {
    const criticals: string[] = [];
    const handlers = CRITICAL_DOMAINS.map((domain) => ({
        domain,
        id: GLib.logSetHandler(domain, GLib.LogLevelFlags.LEVEL_CRITICAL, (_domain, _level, message) => {
            criticals.push(message);
        }),
    }));

    try {
        await run();
    } finally {
        for (const { domain, id } of handlers) {
            GLib.logRemoveHandler(domain, id);
        }
    }

    return criticals;
};

export { collectCriticals };
