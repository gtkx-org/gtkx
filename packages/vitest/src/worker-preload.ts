import { closeSync, openSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

const STDIN_DESCRIPTOR = 0;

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
}
