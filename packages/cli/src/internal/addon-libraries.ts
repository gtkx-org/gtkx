import { readOptionalElfInfo } from "@gtkx/utils";
import { existsSync } from "node:fs";
import { dirname, normalize } from "node:path";

const ORIGIN = /^\$(?:ORIGIN|\{ORIGIN\})(?=\/|$)/;

const directoriesBeside = (path: string, searchPath: string[]): string[] =>
    searchPath.filter((entry) => ORIGIN.test(entry)).map((entry) => entry.replace(ORIGIN, () => dirname(path)));

const collectLibraries = (path: string, inherited: string[], found: Map<string, string>): void => {
    const info = readOptionalElfInfo(path);

    if (info === null) {
        return;
    }

    const hasRunpath = info.runpath.length > 0;
    const passedOn = hasRunpath ? inherited : [...directoriesBeside(path, info.rpath), ...inherited];
    const directories = hasRunpath ? directoriesBeside(path, info.runpath) : passedOn;

    for (const soname of info.needed) {
        const library = directories.map((directory) => `${directory}/${soname}`).find(existsSync);

        if (library !== undefined && !found.has(normalize(library))) {
            found.set(normalize(library), library);
            collectLibraries(library, passedOn, found);
        }
    }
};

/**
 * Lists the shared libraries that the dynamic linker finds for the native addon at `addon` by a path relative to it,
 * and those that they load the same way. Each is spelled as the linker looks it up, through any symbolic link.
 */
const addonLibraries = (addon: string): string[] => {
    const found: Map<string, string> = new Map();
    collectLibraries(addon, [], found);

    return [...found.values()];
};

export { addonLibraries };
