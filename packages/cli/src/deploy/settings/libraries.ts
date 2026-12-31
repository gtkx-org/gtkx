import type { Config } from "@gtkx/config";
import { type GeneratedLibraries, resolveLibraries as expandLibraries } from "@gtkx/codegen";
import { readImportedLibraries, resolveBoundLibraries } from "@gtkx/codegen/internal";
import { readElfInfo } from "@gtkx/utils";
import { basename, join } from "node:path";
import type { GlitterRelease } from "../glitter.js";
import { listFilesRecursive } from "../../internal/list-files.js";
import { findSystemLibrary } from "../tools.js";

type ResolvedLibraries = {
    libraries: string[];
    sharedLibraries: Record<string, string[]>;
    minimumLibraryVersions: Record<string, string>;
};

const assertRecordedLibraries = (root: string): void => {
    if (readImportedLibraries(root) === null) {
        throw new Error(
            `Cannot deploy: the generated bindings that ${root} imports are missing, or do not record the libraries ` +
                "that they load. Run `gtkx codegen` in the project that generates them.",
        );
    }
};

const linkedLibraries = (sharedLibrary: string): string[] => {
    const path = findSystemLibrary(sharedLibrary);

    return path === undefined ? [] : readElfInfo(path).needed;
};

const withoutLinkedLibraries = (listed: string[]): string[] => {
    if (listed.length < 2) {
        return listed;
    }

    const linked = new Set(listed.flatMap(linkedLibraries));

    return listed.filter((sharedLibrary) => !linked.has(sharedLibrary));
};

const requiredSharedLibraries = (generated: GeneratedLibraries | null): Record<string, string[]> =>
    Object.fromEntries(
        Object.entries(generated?.sharedLibraries ?? {}).map(([library, listed]) => [
            library,
            withoutLinkedLibraries(listed),
        ]),
    );

const carriedFilenames = (glitter: GlitterRelease[]): Set<string> =>
    new Set(glitter.flatMap(({ dir }) => listFilesRecursive(join(dir, "lib")).map((file) => basename(file.rel))));

const resolveLibraries = (root: string, config: Config, glitter: GlitterRelease[]): ResolvedLibraries => {
    const generated = readImportedLibraries(root);
    const sharedLibraries = requiredSharedLibraries(generated);

    const libraries = resolveBoundLibraries(
        (config.codegen === false ? generated?.libraries : undefined) ?? expandLibraries(config.libraries),
    );

    const deploy = config.deploy ?? {};
    const carried = carriedFilenames(glitter);

    const isCarried = (library: string): boolean => {
        const names = sharedLibraries[library] ?? [];

        return names.length > 0 && names.every((name) => carried.has(name));
    };

    return {
        libraries: libraries.filter((library) => !isCarried(library)),
        sharedLibraries,
        minimumLibraryVersions: deploy.minimumLibraryVersions ?? {},
    };
};

export { assertRecordedLibraries, resolveLibraries };
