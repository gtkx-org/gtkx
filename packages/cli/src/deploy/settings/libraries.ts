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
    sharedLibraries: Record<string, string>;
    minimumLibraryVersions: Record<string, string>;
};

const DEFAULT_SHARED_LIBRARIES: Record<string, string> = {
    "Adw-1": "libadwaita-1.so.0",
    "Gtk-4.0": "libgtk-4.so.1",
};

const generatedLibraries = (root: string): GeneratedLibraries | null => {
    try {
        return readGeneratedLibraries(resolveStore(root).gi.storeDir);
    } catch {
        return null;
    }
};

const openedSharedLibraries = (generated: GeneratedLibraries | null): Record<string, string> => {
    const opened = { ...DEFAULT_SHARED_LIBRARIES };

    for (const [library, [name]] of Object.entries(generated?.sharedLibraries ?? {})) {
        if (name !== undefined) {
            opened[library] = name;
        }
    }

    return opened;
};

const carriedFilenames = (glitter: GlitterRelease[]): Set<string> =>
    new Set(glitter.flatMap(({ dir }) => listFilesRecursive(join(dir, "lib")).map((file) => basename(file.rel))));

/**
 * Lists the libraries that an app loads from the system, and the shared library that the bindings of each GIR library
 * open: the first that its GIR names. A GIR library whose shared library the app's Glitter carries is left out.
 */
const resolveLibraries = (root: string, config: Config, glitter: GlitterRelease[]): ResolvedLibraries => {
    const generated = generatedLibraries(root);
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

export { resolveLibraries };
