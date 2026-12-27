import type { Config } from "@gtkx/config";
import {
    GLITTER_LOADER_FILENAME,
    resolveGlitterDirs,
    resolveGlitterLibraries,
    resolveGlitterPackage,
} from "@gtkx/config/internal";
import { GLITTER_SOURCES_URL, type GlitterPackage, isPathWithin, sortStrings } from "@gtkx/utils";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import type { DeployArchName, DeployExtraFile, DeploySettings } from "./types.js";
import { listFilesRecursive } from "../internal/list-files.js";
import { GLITTER_DIRNAME, GLITTER_LOADER_PATH } from "../vite-plugins/native.js";
import { downloadPlatformPackage } from "./platform-package.js";
import { isHostArch } from "./settings/arch.js";

type GlitterRelease = {
    dir: string;
    version: string;
    libraries: string[];
    relations: z.infer<typeof packageRelationsSchema>[];
    notices: string[];
    sourcesUrl: string;
    /** The folder of the modules that build the release in a Flatpak, or null when they are to be downloaded. */
    flatpakDir: string | null;
};

const PREFIX = "/usr";
const INTROSPECTION_DIRS = ["share/gir-1.0", "lib/girepository-1.0"];

const relationsSchema = z.object({ depends: z.array(z.string()), recommends: z.array(z.string()) });
const packageRelationsSchema = z.object({ deb: relationsSchema, rpm: relationsSchema });
const sourcesSchema = z.object({ url: z.string() });

/**
 * Reads the files that a release has for GTK and again for each library in an archive of its own, such as `depends.json`
 * and `depends-vte.json`.
 */
const readParts = (dir: string, name: string): string[] =>
    sortStrings(readdirSync(dir).filter((file) => file.startsWith(name))).map((file) =>
        readFileSync(join(dir, file), "utf8"),
    );

const readSourcesUrl = (glitter: GlitterPackage): string =>
    sourcesSchema.parse(JSON.parse(readFileSync(join(glitter.dir, "sources.json"), "utf8"))).url;

const readRelease = (dir: string, libraries: string[], glitter: GlitterPackage | null): GlitterRelease => ({
    dir,
    version: readFileSync(join(dir, "VERSION"), "utf8").trim(),
    libraries,
    relations: readParts(dir, "depends").map((relations) => packageRelationsSchema.parse(JSON.parse(relations))),
    notices: readParts(dir, "NOTICE"),
    sourcesUrl: glitter === null ? GLITTER_SOURCES_URL : readSourcesUrl(glitter),
    flatpakDir: glitter === null ? null : join(glitter.dir, "flatpak"),
});

const downloadPlatform = (name: string, version: string): Promise<string> =>
    downloadPlatformPackage({ name, version, cache: "glitter" });

const resolveGlitterReleases = async (
    config: Config,
    root: string,
    arch: DeployArchName,
): Promise<GlitterRelease[]> => {
    const dirs = await resolveGlitterDirs(config, root, arch, isHostArch(arch) ? undefined : downloadPlatform);

    return dirs.map((dir) =>
        readRelease(dir, resolveGlitterLibraries(config, root), resolveGlitterPackage(config, root)),
    );
};

/** Lists the directories in which the files at `paths` hold a copy of Glitter, whether the app uses Glitter or not. */
const findGlitterCopies = (paths: string[]): string[] =>
    paths.filter((path) => path.endsWith(`/${GLITTER_LOADER_PATH}`)).map(dirname);

/**
 * Lists the directories in which the files at `paths` hold a copy of Glitter: the app's own, and that of each helper
 * command. It lists none for an app that uses the system's GTK, which has no release in `glitter`.
 */
const glitterCopies = (glitter: GlitterRelease[], paths: string[]): string[] =>
    glitter.length === 0 ? [] : findGlitterCopies(paths);

/** Tells whether `path` is a GIR file or typelib of one of `copies` of Glitter. No packaged program loads these. */
const isGlitterIntrospection = (copies: string[], path: string): boolean =>
    copies.some((copy) => INTROSPECTION_DIRS.some((dir) => isPathWithin(join(copy, dir), path)));

/**
 * Replaces the copy of Glitter of each helper command among `files` with a link to the loader of the app's copy, which
 * opens the libraries beside the file that the link leads to. A copy stays when it has a file that the app's lacks, such
 * as a library that only the helper uses.
 */
const shareGlitter = ({ binaryName, glitter }: DeploySettings, files: DeployExtraFile[]): DeployExtraFile[] => {
    const appCopy = resolve(PREFIX, "lib", binaryName, GLITTER_DIRNAME);
    const appFiles = new Set(glitter.flatMap(({ dir }) => listFilesRecursive(dir)).map(({ rel }) => rel));
    const copies = glitterCopies(
        glitter,
        files.map((file) => file.destination),
    ).filter((copy) =>
        files.every(({ destination }) => !isPathWithin(copy, destination) || appFiles.has(relative(copy, destination))),
    );

    return files.flatMap((file) => {
        const copy = copies.find((candidate) => isPathWithin(candidate, file.destination));

        if (copy === undefined) {
            return [file];
        }

        const installed = resolve(PREFIX, copy);

        return installed !== appCopy && file.destination === join(copy, GLITTER_LOADER_FILENAME)
            ? [{ ...file, linkTarget: join(relative(installed, appCopy), GLITTER_LOADER_FILENAME) }]
            : [];
    });
};

export {
    findGlitterCopies,
    type GlitterRelease,
    glitterCopies,
    isGlitterIntrospection,
    resolveGlitterReleases,
    shareGlitter,
};
