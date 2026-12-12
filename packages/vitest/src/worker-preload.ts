import { installGracefulShutdown } from "@gtkx/utils";
import { isMainThread } from "node:worker_threads";
import { readHeadlessOptions, resolveHeadlessOptions, startHeadlessDisplay } from "./headless-display.ts";

process.execArgv = process.execArgv.filter((argument) => argument !== `--import=${import.meta.url}`);

if (isMainThread) {
    const exit = process.exit.bind(process);
    const params = new URL(import.meta.url).searchParams;
    const runtimeRoot = params.get("runtimeRoot") ?? undefined;
    const teardown = await startHeadlessDisplay(resolveHeadlessOptions(readHeadlessOptions(params)), runtimeRoot);

    process.on("exit", teardown);
    installGracefulShutdown({ onSignal: teardown, exit });
}
