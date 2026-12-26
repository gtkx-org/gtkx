import { isPathInside } from "@gtkx/utils";
import { chmodSync, copyFileSync, cpSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { StagedFile } from "../types.js";

const EXECUTABLE_MODE = 0o755;
const READABLE_MODE = 0o644;
const EXECUTABLE_SUFFIXES = [".node", ".so"];
const LINK_MODE = 0o777;
const EXECUTE_MASK = 0o111;

const modeFor = (rel: string): number => {
    const name = rel.split("/").at(-1) ?? rel;

    return EXECUTABLE_SUFFIXES.some((suffix) => name.endsWith(suffix)) ? EXECUTABLE_MODE : READABLE_MODE;
};

const assertInsideRoot = (root: string, rel: string, abs: string): void => {
    if (!isPathInside(root, abs)) {
        throw new Error(`Cannot stage "${rel}": it resolves outside the staging directory`);
    }
};

const clearPlace = (root: string, rel: string): string => {
    const abs = join(root, rel);
    assertInsideRoot(root, rel, abs);
    mkdirSync(dirname(abs), { recursive: true });
    rmSync(abs, { force: true });

    return abs;
};

const placeFile = (root: string, rel: string, mode: number, write: (target: string) => void): StagedFile => {
    const abs = clearPlace(root, rel);
    write(abs);
    chmodSync(abs, mode);

    return { rel, abs, mode, linkTarget: null };
};

const copyInto = (root: string, rel: string, source: string, mode = modeFor(rel)): StagedFile =>
    placeFile(root, rel, mode, (target) => {
        copyFileSync(source, target);
    });

const writeInto = (root: string, rel: string, contents: string, mode = READABLE_MODE): StagedFile =>
    placeFile(root, rel, mode, (target) => {
        writeFileSync(target, contents);
    });

const linkInto = (root: string, rel: string, linkTarget: string): StagedFile => {
    const abs = clearPlace(root, rel);
    symlinkSync(linkTarget, abs);

    return { rel, abs, mode: LINK_MODE, linkTarget };
};

const executableModeFor = (path: string): number =>
    (statSync(path).mode & EXECUTE_MASK) === 0 ? READABLE_MODE : EXECUTABLE_MODE;

const copyTree = (source: string, target: string): void => {
    cpSync(source, target, { recursive: true, verbatimSymlinks: true });
};

export { copyInto, copyTree, EXECUTABLE_MODE, executableModeFor, linkInto, writeInto };
