import type { Config } from "@gtkx/config";
import {
    resolveLibraries as expandLibraries,
    type GeneratedLibraries,
    readGeneratedLibraries,
    resolveStore,
} from "@gtkx/codegen";
import { resolveBoundLibraries } from "@gtkx/codegen/internal";
import { basename, join } from "node:path";
import type { GlitterRelease } from "../glitter.js";
import { listFilesRecursive } from "../../internal/list-files.js";

type ResolvedLibraries = {
    libraries: string[];
    sharedLibraries: Record<string, string[]>;
    minimumLibraryVersions: Record<string, string>;
};

const DEFAULT_SHARED_LIBRARIES: Record<string, string[]> = {
    "Adw-1": ["libadwaita-1.so.0"],
    "Gtk-4.0": ["libgtk-4.so.1"],
};

const generatedLibraries = (root: string): GeneratedLibraries | null => {
    try {
        return readGeneratedLibraries(resolveStore(root).gi.storeDir);
    } catch {
        return null;
    }
};

const carriedFilenames = (glitter: GlitterRelease[]): Set<string> =>
    new Set(glitter.flatMap(({ dir }) => listFilesRecursive(join(dir, "lib")).map((file) => basename(file.rel))));

/**
 * Lists the libraries that an app loads from the system. A shared library that the app's Glitter carries is left out,
 * and so is a GIR library whose shared libraries are all carried.
 */
const resolveLibraries = (root: string, config: Config, glitter: GlitterRelease[]): ResolvedLibraries => {
    const generated = generatedLibraries(root);
    const generatedSharedLibraries = generated?.sharedLibraries ?? {};
    const libraries = resolveBoundLibraries(
        (config.codegen === false ? generated?.libraries : undefined) ?? expandLibraries(config.libraries),
    );
    const deploy = config.deploy ?? {};
    const carried = carriedFilenames(glitter);
    const isCarried = (name: string): boolean => carried.has(name);

    const isLoadedFromSystem = (library: string): boolean => {
        const names = generatedSharedLibraries[library] ?? DEFAULT_SHARED_LIBRARIES[library] ?? [];

        return names.length === 0 || !names.every(isCarried);
    };

    return {
        libraries: libraries.filter(isLoadedFromSystem),
        sharedLibraries: Object.fromEntries(
            Object.entries(generatedSharedLibraries).map(([library, names]) => [
                library,
                names.filter((name) => !isCarried(name)),
            ]),
        ),
        minimumLibraryVersions: deploy.minimumLibraryVersions ?? {},
    };
};

export { resolveLibraries };
