import { setLogWriter } from "@gtkx/runtime/internal";
import { type LogLevelFlags, LogWriterOutput } from "../glib.js";

/**
 * Sets the function that formats and writes out each structured log message logged on the main thread, as GJS's
 * `GLib.log_set_writer_func` does. A later call replaces the function.
 *
 * The function receives the message's level and its fields by name, such as `MESSAGE`, `PRIORITY` and `GLIB_DOMAIN`.
 * Each field holds a copy of its bytes, without the NUL that ends a string, or `null` when it was logged as zero bytes
 * rather than as a string. GLib's default writer, which prints to standard error, writes a message the function
 * returns `GLib.LogWriterOutput.UNHANDLED` for or throws on. It also writes the messages logged on other threads and
 * those logged while JavaScript cannot run: during a call that reads the memory of a typed array directly, and once
 * the application quits. A message the function logs itself goes to GLib's fallback writer, which prints it
 * unformatted.
 *
 * An error the function throws propagates as a signal handler's does, once GLib's default writer has written the
 * message. Under `G_DEBUG=fatal-criticals`, a critical the function handles aborts the process only when it was logged
 * through `g_log`, such as a failed `g_return_if_fail` check. An `ERROR` message aborts the process once the function
 * returns.
 *
 * GLib accepts one writer function per process, so the first call aborts the process if native code has already set
 * one.
 *
 * @param func the function that writes each message
 * @since 2.50
 */
const logSetWriterFunc = (
    func: (logLevel: LogLevelFlags, fields: Record<string, Uint8Array<ArrayBuffer> | null>) => LogWriterOutput,
): void => {
    setLogWriter((logLevel, fields) => func(logLevel, fields) === LogWriterOutput.HANDLED);
};

/**
 * Removes the function `GLib.logSetWriterFunc` set, so that GLib's default writer writes every message again, as GJS's
 * `GLib.log_set_writer_default` does.
 *
 * @since 2.50
 */
const logSetWriterDefault = (): void => {
    setLogWriter(null);
};

export { logSetWriterDefault, logSetWriterFunc };
