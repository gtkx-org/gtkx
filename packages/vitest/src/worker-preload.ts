import { closeSync, openSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

const STDIN_DESCRIPTOR = 0;

const isStoppedResponse = (message: unknown): boolean =>
    typeof message === "object" &&
    message !== null &&
    "__vitest_worker_response__" in message &&
    "type" in message &&
    message.type === "stopped";

/**
 * Tears the display down before Vitest learns that the worker has stopped, because Vitest kills the worker shortly
 * after that. The worker then exits by itself, so that GTK never sees its compositor go away.
 */
const teardownBeforeStopped = (teardown: () => void, exit: () => void): void => {
    const originalSend = process.send?.bind(process);

    if (originalSend === undefined) {
        return;
    }

    process.send = new Proxy(originalSend, {
        apply(send, self, parameters: unknown[]): unknown {
            if (!isStoppedResponse(parameters[0])) {
                return Reflect.apply(send, self, parameters);
            }

            teardown();

            return Reflect.apply(send, self, [parameters[0], exit]);
        },
    });
};

process.execArgv = process.execArgv.filter((argument) => argument !== `--import=${import.meta.url}`);

if (isMainThread) {
    closeSync(STDIN_DESCRIPTOR);
    openSync("/dev/null", "r");
    const exit = process.exit.bind(process);
    const { installGracefulShutdown } = await import("@gtkx/utils");
    const { readHeadlessOptions, resolveHeadlessOptions, startHeadlessDisplay } = await import("./headless-display.ts");
    const params = new URL(import.meta.url).searchParams;
    const runtimeRoot = params.get("runtimeRoot") ?? undefined;
    const teardown = await startHeadlessDisplay(resolveHeadlessOptions(readHeadlessOptions(params)), runtimeRoot);

    process.on("exit", teardown);
    installGracefulShutdown({ onSignal: teardown, exit });
    teardownBeforeStopped(teardown, () => exit());
}
