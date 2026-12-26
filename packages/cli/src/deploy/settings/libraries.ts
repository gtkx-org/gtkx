import type { Config } from "@gtkx/config";
import { type GeneratedLibraries, resolveLibraries as expandLibraries } from "@gtkx/codegen";
import { readImportedLibraries, resolveBoundLibraries } from "@gtkx/codegen/internal";
import { basename, join } from "node:path";
import type { GlitterRelease } from "../glitter.js";
import { listFilesRecursive } from "../../internal/list-files.js";

type ResolvedLibraries = {
    libraries: string[];
    sharedLibraries: Record<string, string>;
    minimumLibraryVersions: Record<string, string>;
};

/**
 * Stops a deployment whose bindings have no record of the libraries they load, since the package would then not
 * require those libraries.
 */
const assertRecordedLibraries = (root: string): void => {
    if (readImportedLibraries(root) === null) {
        throw new Error(
            `Cannot deploy: the generated bindings that ${root} imports are missing, or do not record the libraries ` +
                "that they load. Run `gtkx codegen` in the project that generates them.",
        );
    }
};

const openedSharedLibraries = (generated: GeneratedLibraries | null): Record<string, string> =>
    Object.fromEntries(
        Object.entries(generated?.sharedLibraries ?? {}).flatMap(([library, [name]]) =>
            name === undefined ? [] : [[library, name]],
        ),
    );

const carriedFilenames = (glitter: GlitterRelease[]): Set<string> =>
    new Set(glitter.flatMap(({ dir }) => listFilesRecursive(join(dir, "lib")).map((file) => basename(file.rel))));

/**
 * Lists the libraries that an app loads from the system, and the shared library that the bindings of each GIR library
 * open: the first that its GIR names. A GIR library whose shared library the app's Glitter includes is left out.
 */
const resolveLibraries = (root: string, config: Config, glitter: GlitterRelease[]): ResolvedLibraries => {
    const generated = readImportedLibraries(root);
    const sharedLibraries = openedSharedLibraries(generated);
    const libraries = resolveBoundLibraries(
        (config.codegen === false ? generated?.libraries : undefined) ?? expandLibraries(config.libraries),
    );
    const deploy = config.deploy ?? {};
    const carried = carriedFilenames(glitter);

    const isCarried = (library: string): boolean => {
        const name = sharedLibraries[library];

        return name !== undefined && carried.has(name);
    };

    return {
        libraries: libraries.filter((library) => !isCarried(library)),
        sharedLibraries,
        minimumLibraryVersions: deploy.minimumLibraryVersions ?? {},
    };
};

export { assertRecordedLibraries, resolveLibraries };
