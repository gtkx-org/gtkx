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

const addonLibraries = (addon: string): string[] => {
    const found: Map<string, string> = new Map();
    collectLibraries(addon, [], found);

    return [...found.values()];
};

export { addonLibraries };
