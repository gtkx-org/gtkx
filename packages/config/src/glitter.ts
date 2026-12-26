import { GLITTER_LIBRARIES, GLITTER_VERSION, resolveGlitter, resolveGlitterGir } from "@gtkx/utils";
import { join } from "node:path";
import type { Config } from "./config.ts";

type GlitterConfig = Pick<Config, "future" | "glitter">;

/** The file in a Glitter directory that opens its libraries when a process requires it. */
const GLITTER_LOADER_FILENAME = "glitter.node";

const resolveGlitterVersion = (config: GlitterConfig): string | null =>
    config.future?.v3UseGlitter === true ? (config.glitter?.version ?? GLITTER_VERSION) : null;

/**
 * The GIR libraries that a project's Glitter has besides those of GTK and libadwaita, for a project that lists them. It
 * is empty for a project that uses the system's libraries.
 */
const resolveGlitterLibraries = (config: Config): string[] =>
    resolveGlitterVersion(config) === null ? [] : GLITTER_LIBRARIES;

/**
 * The directory that holds a project's Glitter for one architecture, with those of its `libraries` that Glitter has, as
 * a list. It is empty for a project that uses the system's libraries.
 *
 * @param arch - The architecture as Node.js names it, `x64` or `arm64`.
 * @throws If the release of Glitter cannot be downloaded or has no build for the architecture.
 */
const resolveGlitterDirs = async (config: Config, arch: string): Promise<string[]> => {
    const version = resolveGlitterVersion(config);

    return version === null ? [] : [await resolveGlitter(version, arch, config.libraries)];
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
 * The directories that hold the GIR files of a project's Glitter, as a search path: that of those `libraries` that
 * Glitter has besides GTK and libadwaita, if any, then that of GTK and libadwaita. It is empty for a project that uses
 * the system's libraries.
 *
 * @throws If the release of Glitter cannot be downloaded or has no build for this architecture.
 */
const resolveGlitterGirPath = async (config: GlitterConfig, libraries: string[]): Promise<string[]> => {
    const version = resolveGlitterVersion(config);

    if (version === null) {
        return [];
    }

    const girDir = await resolveGlitterGir(version);

    return libraries.some((library) => GLITTER_LIBRARIES.includes(library))
        ? [join(await resolveGlitter(version, process.arch, libraries), "share/gir-1.0"), girDir]
        : [girDir];
};

export {
    GLITTER_LOADER_FILENAME,
    resolveGlitterArgs,
    resolveGlitterDirs,
    resolveGlitterGirPath,
    resolveGlitterLibraries,
    resolveGlitterVersion,
};
