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
type PlatformFinder = (name: string, version: string) => Promise<string>;

const GLITTER_LOADER_FILENAME = "glitter.node";

const warnDownload = once(() => {
    warn(
        `GTKX uses a download of Glitter from GitHub, because ${GLITTER_PACKAGE} is not installed. GTKX 3 will only use ` +
            "the package. Run gtkx upgrade, which adds it to the project.",
    );
});

const installedGlitterPrefix = (): string | undefined => process.env.GTKX_GLITTER_PREFIX;

const missingPackage = (name: string): Error =>
    new Error(`Cannot find ${name}, which has the GTK and libadwaita that this project uses; is it installed?`);

const refuseMissingPlatform: PlatformFinder = (name, version) => Promise.reject(missingPackage(`${name}@${version}`));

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

const getGlitterLibraries = (libraries: string[], girPath: string[]): string[] => {
    const included = resolveIncludedLibraries(libraries, girPath);

    return GLITTER_LIBRARIES.filter((library) => included.has(library));
};

const resolveGlitterLibraries = (config: Config, root: string): string[] =>
    isGlitterEnabled(config)
        ? getGlitterLibraries(config.libraries ?? [], resolveGirDirs(config.girPath, root, true))
        : [];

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

const resolveGlitterArgs = async (config: Config, root: string): Promise<string[]> => {
    const dirs = await resolveGlitterDirs(config, root, process.arch);

    return dirs.flatMap((dir) => ["--require", join(dir, GLITTER_LOADER_FILENAME)]);
};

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
    const glitterLibraries = getGlitterLibraries(libraries, girPath);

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
