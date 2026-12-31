import { CHANGED_VARIABLES, isPathWithin } from "@gtkx/utils";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

type Command = [file: string, ...args: string[]];
type RelaunchHandler = (args: string[]) => void;

const SERVICE_FLAG = "--gapplication-service";
const BUN_EXECUTABLE_ROOT = "/$bunfs/";
const FLATPAK_SPAWN = "/usr/bin/flatpak-spawn";
const FLATPAK_UPDATE_MARKER = "/app/.updated";
let isRequested = false;

const findLauncher = (bundle: string): string | undefined => {
    const directory = dirname(bundle);
    const launcher = join(directory, "../../bin", basename(directory));

    return directory === dirname(process.execPath) && existsSync(launcher) ? launcher : undefined;
};

const findApplicationFile = (): string | undefined => {
    const { APPDIR, APPIMAGE } = process.env;
    const bundle = process.argv[1];

    if (APPDIR !== undefined && isPathWithin(APPDIR, process.execPath)) {
        return APPIMAGE;
    }

    if (bundle?.startsWith(BUN_EXECUTABLE_ROOT)) {
        return process.execPath;
    }

    return bundle === undefined ? undefined : findLauncher(bundle);
};

const initialEnvironment = (): Record<string, string> =>
    Object.fromEntries(
        readFileSync("/proc/self/environ", "utf8")
            .split("\0")
            .filter((entry) => entry.includes("="))
            .map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]),
    );

const changedVariables = (): string[] => {
    const initial = initialEnvironment();
    const earlier = process.env[CHANGED_VARIABLES]?.split(" ") ?? [];
    const names = Object.keys({ ...initial, ...process.env }).filter((name) => process.env[name] !== initial[name]);

    return [...new Set([...earlier, ...names])];
};

const variableOption = (name: string): string => {
    const value = process.env[name];

    return value === undefined ? `--unset-env=${name}` : `--env=${name}=${value}`;
};

const applicationCommand = (file: string, args: string[]): Command => {
    const names = changedVariables();
    process.env[CHANGED_VARIABLES] = names.join(" ");

    return existsSync(FLATPAK_UPDATE_MARKER)
        ? [FLATPAK_SPAWN, "--latest-version", ...[...names, CHANGED_VARIABLES].map(variableOption), file, ...args]
        : [file, ...args];
};

const startAgain = (args: string[]): void => {
    const applicationFile = findApplicationFile();

    const [file, ...fileArgs]: Command =
        applicationFile === undefined
            ? [process.execPath, ...process.execArgv, ...process.argv.slice(1, 2), ...args]
            : applicationCommand(applicationFile, args);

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
