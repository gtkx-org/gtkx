import { isPathWithin } from "@gtkx/utils";
import { spawn } from "node:child_process";

/** Starts the application again with `args`, once the process ends. */
type RelaunchHandler = (args: string[]) => void;

const SERVICE_FLAG = "--gapplication-service";
const BUN_EXECUTABLE_ROOT = "/$bunfs/";

/**
 * Finds the one file that holds the whole application: the AppImage that the process runs from, or an executable that
 * Bun compiled. Programs that an AppImage starts, such as the shell of a terminal, inherit its variables, so they count
 * only for a process inside the mounted image.
 */
const findApplicationFile = (): string | undefined => {
    const { APPDIR, APPIMAGE } = process.env;

    if (APPDIR !== undefined && isPathWithin(APPDIR, process.execPath)) {
        return APPIMAGE;
    }

    return process.argv[1]?.startsWith(BUN_EXECUTABLE_ROOT) ? process.execPath : undefined;
};

/** Replaces the process, which keeps its ID and its terminal, or starts another one on Deno, which has no `execve`. */
const startAgain = (args: string[]): void => {
    const applicationFile = findApplicationFile();
    const file = applicationFile ?? process.execPath;
    const fileArgs = applicationFile === undefined ? [...process.execArgv, ...process.argv.slice(1, 2), ...args] : args;

    if (process.execve) {
        process.execve(file, [file, ...fileArgs]);
    } else {
        spawn(file, fileArgs, { detached: true, stdio: "inherit" }).unref();
    }
};

let handler: RelaunchHandler = (args) => {
    process.once("exit", () => {
        startAgain(args);
    });
};
let isRequested = false;

/**
 * Starts the application again once the process ends, with its own arguments and the environment it then has. Only the
 * first call takes effect.
 *
 * @param showsWindow Whether to leave out `--gapplication-service`, with which the application would show no window.
 */
const requestRelaunch = (showsWindow: boolean): void => {
    if (isRequested) {
        return;
    }

    isRequested = true;
    const args = process.argv.slice(2);
    handler(showsWindow ? args.filter((argument) => argument !== SERVICE_FLAG) : args);
};

/** Replaces how {@link requestRelaunch} starts the application again, for a process that another one manages. */
const setRelaunchHandler = (replacement: RelaunchHandler): void => {
    handler = replacement;
};

export { requestRelaunch, setRelaunchHandler };
