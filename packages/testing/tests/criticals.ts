import * as GLib from "@gtkx/gi/glib";

const COLLECTED_LEVELS = GLib.LogLevelFlags.LEVEL_CRITICAL | GLib.LogLevelFlags.LEVEL_WARNING;
const decoder = new TextDecoder();

const collectCriticals = async (run: () => void | Promise<void>): Promise<string[]> => {
    const criticals: string[] = [];

    GLib.logSetWriterFunc((logLevel, fields) => {
        if (logLevel & COLLECTED_LEVELS && fields.MESSAGE) {
            criticals.push(decoder.decode(fields.MESSAGE));

            return GLib.LogWriterOutput.HANDLED;
        }

        return GLib.LogWriterOutput.UNHANDLED;
    });

    try {
        await run();
    } finally {
        GLib.logSetWriterDefault();
    }

    return criticals;
};

export { collectCriticals };
