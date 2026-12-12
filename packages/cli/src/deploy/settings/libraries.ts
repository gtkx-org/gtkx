import type { Config } from "@gtkx/config";
import {
    resolveLibraries as expandLibraries,
    type GeneratedLibraries,
    readGeneratedLibraries,
    resolveStore,
} from "@gtkx/codegen";
import { resolveBoundLibraries } from "@gtkx/codegen/internal";
import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { readElfInfo } from "../node-runtime/elf.js";
import type { DeploySharedLibrary } from "../types.js";

type ResolvedLibraries = {
    libraries: string[];
    sharedLibraries: Record<string, DeploySharedLibrary[]>;
    minimumLibraryVersions: Record<string, string>;
};

const SYSTEM_LIBRARY_DIRECTORIES = new Set([
    "/lib",
    "/lib64",
    "/lib/aarch64-linux-gnu",
    "/lib/x86_64-linux-gnu",
    "/usr/lib",
    "/usr/lib64",
    "/usr/lib/aarch64-linux-gnu",
    "/usr/lib/x86_64-linux-gnu",
]);

const generatedLibraries = (root: string): GeneratedLibraries | null => {
    try {
        return readGeneratedLibraries(resolveStore(root).gi.storeDir);
    } catch {
        return null;
    }
};

const findSoname = (sharedLibrary: string): string | null => {
    if (!sharedLibrary.includes("/")) {
        return sharedLibrary;
    }

    if (!SYSTEM_LIBRARY_DIRECTORIES.has(dirname(sharedLibrary)) || !existsSync(sharedLibrary)) {
        return null;
    }

    return readElfInfo(sharedLibrary).soname ?? basename(sharedLibrary);
};

const resolveSharedLibraries = (generated: GeneratedLibraries | null): Record<string, DeploySharedLibrary[]> =>
    Object.fromEntries(
        Object.entries(generated?.sharedLibraries ?? {}).map(([library, names]) => [
            library,
            names.map((name) => ({ name, soname: findSoname(name) })),
        ]),
    );

const resolveLibraries = (root: string, config: Config): ResolvedLibraries => {
    const generated = generatedLibraries(root);
    const libraries = resolveBoundLibraries(
        (config.codegen === false ? generated?.libraries : undefined) ?? expandLibraries(config.libraries),
    );
    const deploy = config.deploy ?? {};

    return {
        libraries,
        sharedLibraries: resolveSharedLibraries(generated),
        minimumLibraryVersions: deploy.minimumLibraryVersions ?? {},
    };
};

export { resolveLibraries };
