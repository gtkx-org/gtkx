import { isPathInside, isPathWithin } from "@gtkx/utils";
import { realpathSync, type Stats, statSync } from "node:fs";
import { resolve } from "node:path";
import { PO_DIRNAME } from "../i18n/catalogs.js";
import { deployOutDirFor } from "../internal/deploy-out-dir.js";
import { sourceDirFor } from "../internal/source-imports.js";

type WatchIgnore = (path: string, stats?: Stats) => boolean;

const REFERENCE_DIR = ".gtkx";

const isDirectoryOutside = (projectRoot: string, link: string): boolean => {
    try {
        return !isPathWithin(projectRoot, realpathSync(link)) && statSync(link).isDirectory();
    } catch {
        return false;
    }
};

/**
 * Creates the filter of the paths that a watcher of the project at `root` skips: its deploy output, its generated
 * reference, and every link to a directory outside it, such as `var/run` of a Flatpak build directory. It keeps such
 * links in the source directory, and a linked `po` directory.
 */
const createWatchIgnore = (root: string, deployOutDir: string | undefined): WatchIgnore => {
    const projectRoot = resolve(root);
    const followed = [sourceDirFor(projectRoot), resolve(projectRoot, PO_DIRNAME)];
    const generated = [deployOutDirFor(projectRoot, deployOutDir), resolve(projectRoot, REFERENCE_DIR)].filter(
        (directory) => isPathInside(projectRoot, directory),
    );

    return (path, stats) =>
        generated.some((directory) => isPathWithin(directory, resolve(path))) ||
        (stats?.isSymbolicLink() === true &&
            !followed.some((directory) => isPathWithin(directory, resolve(path))) &&
            isDirectoryOutside(projectRoot, path));
};

export { createWatchIgnore, type WatchIgnore };
