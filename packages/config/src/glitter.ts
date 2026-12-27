import {
    combineGlitter,
    downloadGlitter,
    downloadGlitterGir,
    findGlitterPackage,
    findGlitterPlatform,
    GLITTER_LIBRARIES,
    GLITTER_PACKAGE,
    type GlitterPackage,
    glitterPlatformPackage,
    libraryArchivesFor,
    once,
    warn,
} from "@gtkx/utils";
import { join } from "node:path";
import { type Config, isGlitterEnabled } from "./config.ts";
import { resolveIncludedLibraries } from "./gir-includes.ts";
import { GIR_DIRECTORY, resolveGirDirs } from "./gir-path.ts";

type GlitterConfig = Pick<Config, "future" | "glitter">;

/** Finds the folder of a package that has Glitter's libraries for one architecture, when a project has not installed it. */
type PlatformFinder = (name: string, version: string) => Promise<string>;

/** The file in a Glitter directory that opens its libraries when a process requires it. */
const GLITTER_LOADER_FILENAME = "glitter.node";

const warnDownload = once(() => {
    warn(
        `GTKX uses a download of Glitter from GitHub, because ${GLITTER_PACKAGE} is not installed. GTKX 3 will only use ` +
            "the package. Run gtkx upgrade, which adds it to the project.",
    );
});

/**
 * The prefix that a project's Glitter is installed in, where the dynamic linker finds it, or undefined when each app
 * includes its own copy. The manifest of a source Flatpak sets it, since it builds Glitter into `/app`.
 */
const installedGlitterPrefix = (): string | undefined => process.env.GTKX_GLITTER_PREFIX;

const missingPackage = (name: string): Error =>
    new Error(`Cannot find ${name}, which has the GTK and libadwaita that this project uses; is it installed?`);

const refuseMissingPlatform: PlatformFinder = (name, version) => Promise.reject(missingPackage(`${name}@${version}`));

/**
 * Finds the `@gtkx/glitter` that a project uses, or null when it uses the release that GTKX downloads.
 *
 * @throws If `glitter` is `true` and the package is not installed.
 */
const resolveGlitterPackage = (config: GlitterConfig, root: string): GlitterPackage | null => {
    const installed = findGlitterPackage(root);

    if (installed === null) {
        if (config.glitter === true) {
            throw missingPackage(GLITTER_PACKAGE);
        }

        warnDownload();
    }

    return installed;
};

const resolvePlatform = async (glitter: GlitterPackage, arch: string, findMissing: PlatformFinder): Promise<string> =>
    findGlitterPlatform(glitter, arch) ?? (await findMissing(glitterPlatformPackage(arch), glitter.version));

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
    isGlitterEnabled(config)
        ? glitterLibrariesOf(config.libraries ?? [], resolveGirDirs(config.girPath, root, true))
        : [];

/**
 * The directory that holds a project's Glitter for one architecture, with the libraries that
 * {@link resolveGlitterLibraries} finds, as a list. It is empty for a project that uses the system's libraries, and
 * where `GTKX_GLITTER_PREFIX` is the prefix that Glitter is installed in.
 *
 * @param root - The project's directory, which `@gtkx/glitter` is found from and `girPath` is relative to.
 * @param arch - The architecture as Node.js names it, `x64` or `arm64`.
 * @param findMissing - Finds the package for the architecture where the project has not installed it.
 * @throws If `glitter` is `true` and `@gtkx/glitter` is not installed, if the package for the architecture is missing,
 * or if Glitter cannot be downloaded.
 */
const resolveGlitterDirs = async (
    config: Config,
    root: string,
    arch: string,
    findMissing: PlatformFinder = refuseMissingPlatform,
): Promise<string[]> => {
    if (!isGlitterEnabled(config) || installedGlitterPrefix() !== undefined) {
        return [];
    }

    const glitter = resolveGlitterPackage(config, root);
    const libraries = resolveGlitterLibraries(config, root);

    return glitter === null
        ? [await downloadGlitter(arch, libraries)]
        : [combineGlitter(await resolvePlatform(glitter, arch, findMissing), glitter.version, arch, libraries)];
};

/**
 * The Node.js arguments that load a project's Glitter into a process before anything opens GTK. They are empty where
 * {@link resolveGlitterDirs} is.
 *
 * @param root - The project's directory, which `@gtkx/glitter` is found from and `girPath` is relative to.
 * @throws If {@link resolveGlitterDirs} does.
 */
const resolveGlitterArgs = async (config: Config, root: string): Promise<string[]> => {
    const dirs = await resolveGlitterDirs(config, root, process.arch);

    return dirs.flatMap((dir) => ["--require", join(dir, GLITTER_LOADER_FILENAME)]);
};

/**
 * The directories that hold the GIR files of a project's Glitter, as a search path: those of the libraries besides GTK
 * and libadwaita that `libraries` need, if any, then that of GTK and libadwaita. It is empty for a project that uses
 * the system's libraries.
 *
 * @param root - The project's directory, which `@gtkx/glitter` is found from.
 * @param girPath - The directories that hold the GIR files of the other libraries.
 * @throws If {@link resolveGlitterDirs} does.
 */
const resolveGlitterGirPath = async (
    config: GlitterConfig,
    root: string,
    libraries: string[],
    girPath: string[],
): Promise<string[]> => {
    if (!isGlitterEnabled(config)) {
        return [];
    }

    const prefix = installedGlitterPrefix();

    if (prefix !== undefined) {
        return [join(prefix, "share", GIR_DIRECTORY)];
    }

    const glitter = resolveGlitterPackage(config, root);
    const glitterLibraries = glitterLibrariesOf(libraries, girPath);

    if (glitter !== null) {
        const platform = await resolvePlatform(glitter, process.arch, refuseMissingPlatform);

        return [
            ...libraryArchivesFor(glitterLibraries).map((archive) => join(platform, archive, "share", GIR_DIRECTORY)),
            join(platform, "gir"),
        ];
    }

    const girDir = await downloadGlitterGir();

    return glitterLibraries.length === 0
        ? [girDir]
        : [join(await downloadGlitter(process.arch, glitterLibraries), "share", GIR_DIRECTORY), girDir];
};

export {
    GLITTER_LOADER_FILENAME,
    resolveGlitterArgs,
    resolveGlitterDirs,
    resolveGlitterGirPath,
    resolveGlitterLibraries,
    resolveGlitterPackage,
};
