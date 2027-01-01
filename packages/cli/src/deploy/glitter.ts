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
import { COMPILED_SCHEMAS_FILENAME } from "../settings/compile.js";
import { glitterSchemaDir, schemaFilesIn } from "../settings/installed.js";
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
    flatpakDir: string | null;
};

const PREFIX = "/usr";
const INTROSPECTION_DIRS = ["share/gir-1.0", "lib/girepository-1.0"];
const LINKED_FILES = [GLITTER_LOADER_FILENAME, join(glitterSchemaDir(""), COMPILED_SCHEMAS_FILENAME)];
const relationsSchema = z.object({ depends: z.array(z.string()), recommends: z.array(z.string()) });
const packageRelationsSchema = z.object({ deb: relationsSchema, rpm: relationsSchema });
const sourcesSchema = z.object({ url: z.string() });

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

const glitterSchemaFiles = ({ glitter }: DeploySettings): string[] =>
    glitter.flatMap(({ dir }) => schemaFilesIn(glitterSchemaDir(dir)));

const findGlitterCopies = (paths: string[]): string[] =>
    paths.filter((path) => path.endsWith(`/${GLITTER_LOADER_PATH}`)).map(dirname);

const glitterCopies = (glitter: GlitterRelease[], paths: string[]): string[] =>
    glitter.length === 0 ? [] : findGlitterCopies(paths);

const isGlitterIntrospection = (copies: string[], path: string): boolean =>
    copies.some((copy) => INTROSPECTION_DIRS.some((dir) => isPathWithin(join(copy, dir), path)));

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

        const path = relative(copy, file.destination);
        const installed = resolve(PREFIX, file.destination);
        const shared = join(appCopy, path);

        return installed !== shared && LINKED_FILES.includes(path)
            ? [{ ...file, linkTarget: relative(dirname(installed), shared) }]
            : [];
    });
};

export {
    findGlitterCopies,
    type GlitterRelease,
    glitterCopies,
    glitterSchemaFiles,
    isGlitterIntrospection,
    resolveGlitterReleases,
    shareGlitter,
};
