import * as GLib from "@gtkx/gi/glib";

/** Runs `run` and returns the messages logged at `level` in `domain` while it runs; `""` is the default domain. */
const collectLogMessages = (domain: string, level: GLib.LogLevelFlags, run: () => void): string[] => {
    const messages: string[] = [];
    const handler = GLib.logSetHandler(domain, level, (_domain, _level, message) => {
        messages.push(message);
    });

    try {
        run();
    } finally {
        GLib.logRemoveHandler(domain, handler);
    }

    return messages;
};

export { collectLogMessages };
