import * as GLib from "@gtkx/gi/glib";

const CRITICAL_DOMAINS = ["Gtk", "Gdk"];

const collectCriticals = async (run: () => Promise<void>): Promise<string[]> => {
    const criticals: string[] = [];
    const handlers = CRITICAL_DOMAINS.map((domain) =>
        GLib.logSetHandler(domain, GLib.LogLevelFlags.LEVEL_CRITICAL, (_domain, _level, message) => {
            criticals.push(message);
        }),
    );

    try {
        await run();
    } finally {
        for (const [index, domain] of CRITICAL_DOMAINS.entries()) {
            GLib.logRemoveHandler(domain, handlers[index] ?? 0);
        }
    }

    return criticals;
};

export { collectCriticals };
