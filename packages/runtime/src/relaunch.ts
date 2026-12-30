import { isPathWithin } from "@gtkx/utils";
import { spawn } from "node:child_process";

type RelaunchHandler = (args: string[]) => void;

const SERVICE_FLAG = "--gapplication-service";
const BUN_EXECUTABLE_ROOT = "/$bunfs/";
let isRequested = false;

const findApplicationFile = (): string | undefined => {
    const { APPDIR, APPIMAGE } = process.env;

    if (APPDIR !== undefined && isPathWithin(APPDIR, process.execPath)) {
        return APPIMAGE;
    }

    return process.argv[1]?.startsWith(BUN_EXECUTABLE_ROOT) ? process.execPath : undefined;
};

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

const requestRelaunch = (shouldShowWindow: boolean): void => {
    if (isRequested) {
        return;
    }

    isRequested = true;
    const args = process.argv.slice(2);
    handler(shouldShowWindow ? args.filter((argument) => argument !== SERVICE_FLAG) : args);
};

const setRelaunchHandler = (replacement: RelaunchHandler): void => {
    handler = replacement;
};

export { requestRelaunch, setRelaunchHandler };
