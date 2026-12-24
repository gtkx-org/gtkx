import { GLITTER_VERSION, resolveGlitter, resolveGlitterGir } from "@gtkx/utils";
import { join } from "node:path";
import type { Config } from "./config.ts";

/** The file in a Glitter directory that opens its libraries when a process requires it. */
const GLITTER_LOADER_FILENAME = "glitter.node";

const resolveGlitterVersion = (config: Config): string | null =>
    config.future?.v3UseGlitter === true ? (config.glitter?.version ?? GLITTER_VERSION) : null;

/**
 * The directory that holds a project's Glitter for one architecture, as a list. It is empty for a project that uses the
 * system's libraries.
 *
 * @param arch - The architecture as Node.js names it, `x64` or `arm64`.
 * @throws If the release of Glitter cannot be downloaded or has no build for the architecture.
 */
const resolveGlitterDirs = async (config: Config, arch: string): Promise<string[]> => {
    const version = resolveGlitterVersion(config);

    return version === null ? [] : [await resolveGlitter(version, arch)];
};

/**
 * The Node.js arguments that load a project's Glitter into a process before anything opens GTK. They are empty for a
 * project that uses the system's libraries.
 *
 * @throws If the release of Glitter cannot be downloaded or has no build for this architecture.
 */
const resolveGlitterArgs = async (config: Config): Promise<string[]> => {
    const dirs = await resolveGlitterDirs(config, process.arch);

    return dirs.flatMap((dir) => ["--require", join(dir, GLITTER_LOADER_FILENAME)]);
};

/**
 * The directory that holds the GIR files of a project's Glitter, as a search path. It is empty for a project that uses
 * the system's libraries.
 *
 * @throws If the release of Glitter cannot be downloaded or has no build for this architecture.
 */
const resolveGlitterGirPath = async (config: Config): Promise<string[]> => {
    const version = resolveGlitterVersion(config);

    return version === null ? [] : [await resolveGlitterGir(version)];
};

export {
    GLITTER_LOADER_FILENAME,
    resolveGlitterArgs,
    resolveGlitterDirs,
    resolveGlitterGirPath,
    resolveGlitterVersion,
};
