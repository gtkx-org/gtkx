import * as GLib from "@gtkx/gi/glib";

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
