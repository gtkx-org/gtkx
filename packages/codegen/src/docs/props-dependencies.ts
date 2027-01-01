import { createHash } from "node:crypto";
import { dirname } from "node:path";
import ts from "typescript";
import { z } from "zod";
import { PROPS_COMPILER_OPTIONS, PROPS_ORIGIN } from "./props-modules.js";

type PropsResolution = z.infer<typeof propsResolutionSchema>;
type PropsDependencies = z.infer<typeof propsDependenciesSchema>;

const propsResolutionSchema = z.object({
    specifier: z.string(),
    containingFile: z.string(),
    fileName: z.string().nullable(),
});

const propsDependenciesSchema = z.object({
    files: z.array(z.string()),
    resolutions: z.array(propsResolutionSchema),
    value: z.string(),
});

const dependencyHash = (sources: Iterable<string>): string => {
    const hash = createHash("sha256");

    for (const source of sources) {
        hash.update(source);
        hash.update("\0");
    }

    return hash.digest("hex");
};

const propsDependencies = (
    sources: ReadonlyMap<string, string>,
    resolutions: PropsResolution[],
): PropsDependencies => ({
    files: sources.keys().toArray(),
    resolutions,
    value: dependencyHash(sources.values()),
});

const mapPropsDependencyPaths = (
    { files, resolutions, value }: PropsDependencies,
    mapPath: (path: string) => string,
): PropsDependencies => ({
    files: files.map(mapPath),
    resolutions: resolutions.map(({ specifier, containingFile, fileName }) => ({
        specifier,
        containingFile: mapPath(containingFile),
        fileName: fileName === null ? null : mapPath(fileName),
    })),
    value,
});

const readDependency = (file: string): string => {
    const source = ts.sys.readFile(file);

    if (source === undefined) {
        throw new Error(`Cannot read reference dependency ${file}`);
    }

    return source;
};

const hasFreshPropsDependencies = (dependencies: PropsDependencies): boolean => {
    try {
        if (dependencyHash(dependencies.files.map(readDependency)) !== dependencies.value) {
            return false;
        }

        const cache = ts.createModuleResolutionCache(
            dirname(PROPS_ORIGIN),
            (fileName) => fileName,
            PROPS_COMPILER_OPTIONS,
        );

        return dependencies.resolutions.every(({ specifier, containingFile, fileName }) => {
            const resolved = ts.resolveModuleName(
                specifier,
                containingFile,
                PROPS_COMPILER_OPTIONS,
                ts.sys,
                cache,
            ).resolvedModule;

            return (resolved?.resolvedFileName ?? null) === fileName;
        });
    } catch {
        return false;
    }
};

export {
    hasFreshPropsDependencies,
    mapPropsDependencyPaths,
    propsDependenciesSchema,
    propsDependencies,
    type PropsDependencies,
    type PropsResolution,
};
