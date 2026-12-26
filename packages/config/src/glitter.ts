import { GLITTER_LIBRARIES, GLITTER_VERSION, resolveGlitter, resolveGlitterGir } from "@gtkx/utils";
import { join } from "node:path";
import type { Config } from "./config.ts";
import { resolveIncludedLibraries } from "./gir-includes.ts";
import { GIR_DIRECTORY, resolveGirDirs } from "./gir-path.ts";

type GlitterConfig = Pick<Config, "future" | "glitter">;

/** The file in a Glitter directory that opens its libraries when a process requires it. */
const GLITTER_LOADER_FILENAME = "glitter.node";

/**
 * The prefix that a project's Glitter is installed in, where the dynamic linker finds it, or undefined when each app
 * carries its own copy. The manifest of a source Flatpak sets it, since it builds Glitter into `/app`.
 */
const installedGlitterPrefix = (): string | undefined => process.env.GTKX_GLITTER_PREFIX;

const resolveGlitterVersion = (config: GlitterConfig): string | null =>
    config.future?.v3UseGlitter === true ? (config.glitter?.version ?? GLITTER_VERSION) : null;

const glitterLibrariesOf = (libraries: string[], girPath: string[]): string[] => {
    const included = resolveIncludedLibraries(libraries, girPath);

    return GLITTER_LIBRARIES.filter((library) => included.has(library));
};

/**
 * The GIR libraries besides those of GTK and libadwaita that a project uses from its Glitter: those in its `libraries`,
 * and those that the GIR files of its `libraries` include, at any depth. It is empty for a project that uses the
 * system's libraries.
 *
 * @param root - The directory that the project's `girPath` is relative to.
 */
const resolveGlitterLibraries = (config: Config, root: string): string[] =>
    resolveGlitterVersion(config) === null
        ? []
        : glitterLibrariesOf(config.libraries ?? [], resolveGirDirs(config.girPath, root, config.future));

/**
 * The directory that holds a project's Glitter for one architecture, with the libraries that
 * {@link resolveGlitterLibraries} finds, as a list. It is empty for a project that uses the system's libraries, and
 * where `GTKX_GLITTER_PREFIX` names the prefix that Glitter is installed in.
 *
 * @param root - The directory that the project's `girPath` is relative to.
 * @param arch - The architecture as Node.js names it, `x64` or `arm64`.
 * @throws If the release of Glitter cannot be downloaded or has no build for the architecture.
 */
const resolveGlitterDirs = async (config: Config, root: string, arch: string): Promise<string[]> => {
    const version = resolveGlitterVersion(config);

    return version === null || installedGlitterPrefix() !== undefined
        ? []
        : [await resolveGlitter(version, arch, resolveGlitterLibraries(config, root))];
};

/**
 * The Node.js arguments that load a project's Glitter into a process before anything opens GTK. They are empty where
 * {@link resolveGlitterDirs} is.
 *
 * @param root - The directory that the project's `girPath` is relative to.
 * @throws If the release of Glitter cannot be downloaded or has no build for this architecture.
 */
const resolveGlitterArgs = async (config: Config, root: string): Promise<string[]> => {
    const dirs = await resolveGlitterDirs(config, root, process.arch);

    return dirs.flatMap((dir) => ["--require", join(dir, GLITTER_LOADER_FILENAME)]);
};

/**
 * The directories that hold the GIR files of a project's Glitter, as a search path: that of the libraries besides GTK
 * and libadwaita that `libraries` need, if any, then that of GTK and libadwaita. It is empty for a project that uses
 * the system's libraries.
 *
 * @param girPath - The directories that hold the GIR files of the other libraries.
 * @throws If the release of Glitter cannot be downloaded or has no build for this architecture.
 */
const resolveGlitterGirPath = async (
    config: GlitterConfig,
    libraries: string[],
    girPath: string[],
): Promise<string[]> => {
    const version = resolveGlitterVersion(config);

    if (version === null) {
        return [];
    }

    const prefix = installedGlitterPrefix();

    if (prefix !== undefined) {
        return [join(prefix, "share", GIR_DIRECTORY)];
    }

    const girDir = await resolveGlitterGir(version);
    const glitterLibraries = glitterLibrariesOf(libraries, girPath);

    return glitterLibraries.length === 0
        ? [girDir]
        : [join(await resolveGlitter(version, process.arch, glitterLibraries), "share", GIR_DIRECTORY), girDir];
};

export {
    GLITTER_LOADER_FILENAME,
    resolveGlitterArgs,
    resolveGlitterDirs,
    resolveGlitterGirPath,
    resolveGlitterLibraries,
    resolveGlitterVersion,
};
