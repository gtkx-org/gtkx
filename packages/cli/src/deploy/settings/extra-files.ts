import { isPathInside, sortStrings } from "@gtkx/utils";
import { readdirSync, realpathSync, type Stats, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";
import type { DeployConfig, DeployExtraFile } from "../types.js";
import { glitterCopies, type GlitterRelease, isGlitterIntrospection } from "../glitter.js";

type ExtraFiles = NonNullable<DeployConfig["extraFiles"]>;
type ExtraFileEntry = NonNullable<ExtraFiles[string]>;

const OCTAL_RADIX = 8;

const statSource = (root: string, file: DeployExtraFile): Stats => {
    try {
        return statSync(resolve(root, file.source));
    } catch {
        throw new Error(
            `Cannot install "${file.destination}": its source "${file.source}" does not exist, or is a symbolic link ` +
                "that leads nowhere",
        );
    }
};

const sourceStats = (root: string, file: DeployExtraFile): Stats => {
    const stats = statSource(root, file);

    if (!stats.isFile() && !stats.isDirectory()) {
        throw new Error(`Cannot install "${file.destination}": its source "${file.source}" is not a file or directory`);
    }

    return stats;
};

/**
 * Returns what the link that a package holds for the file at `rel` in `directory` points to, or null when the package
 * holds the file itself: `rel` passes through no symbolic link, or leads out of `directory`.
 */
const getLinkTarget = (directory: string, rel: string): string | null => {
    const path = join(directory, rel);
    const target = realpathSync(path);

    return target !== path && isPathInside(directory, target) ? relative(dirname(path), target) : null;
};

const expandDirectory = (root: string, file: DeployExtraFile): DeployExtraFile[] => {
    const directory = realpathSync(resolve(root, file.source));

    return sortStrings(readdirSync(directory, { encoding: "utf8", recursive: true })).flatMap((rel) => {
        const entry = { ...file, destination: join(file.destination, rel), source: join(file.source, rel) };

        return sourceStats(root, entry).isDirectory() ? [] : [{ ...entry, linkTarget: getLinkTarget(directory, rel) }];
    });
};

const expandExtraFile = (root: string, file: DeployExtraFile): DeployExtraFile[] =>
    sourceStats(root, file).isDirectory() ? expandDirectory(root, file) : [file];

const resolveExtraFile = (destination: string, entry: ExtraFileEntry): DeployExtraFile => {
    const normalizedDestination = normalize(destination);

    if (typeof entry === "string") {
        return { destination: normalizedDestination, source: entry, mode: null, linkTarget: null };
    }

    const mode = entry.mode === undefined ? null : Number.parseInt(entry.mode, OCTAL_RADIX);

    return { destination: normalizedDestination, source: entry.source, mode, linkTarget: null };
};

/** Lists the files that `extraFiles` installs, without the GIR files and typelibs of a helper command's Glitter. */
const resolveExtraFiles = (root: string, glitter: GlitterRelease[], extraFiles: ExtraFiles = {}): DeployExtraFile[] => {
    const files = Object.entries(extraFiles).flatMap(([destination, entry]) =>
        expandExtraFile(root, resolveExtraFile(destination, entry)),
    );
    const copies = glitterCopies(
        glitter,
        files.map((file) => file.destination),
    );

    return files.filter((file) => !isGlitterIntrospection(copies, file.destination));
};

export { resolveExtraFiles };
