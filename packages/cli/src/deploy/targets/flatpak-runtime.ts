import { readOptionalElfInfo, warn } from "@gtkx/utils";
import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { DeployPayload, DeploySettings } from "../types.js";
import { elfMachineFor } from "../settings/arch.js";
import { findFlatpakRef } from "../tools.js";
import { runtimeLabelFor } from "./flatpak-manifest.js";

type LibraryUser = {
    name: string;
    sharedLibraries: string[];
    failure: string;
};

const sharedLibrariesIn = (location: string, settings: DeploySettings): string[] =>
    ["lib", "lib64", `lib/${settings.arch.flatpak}-linux-gnu`]
        .map((dir) => join(location, "files", dir))
        .filter(existsSync)
        .flatMap((dir) => readdirSync(dir));

const listedLibraries = ({ libraries, sharedLibraries }: DeploySettings): LibraryUser[] =>
    libraries.map((library) => ({
        name: library,
        sharedLibraries: sharedLibraries[library] ?? [],
        failure: "the flatpak fails to start",
    }));

const stagedBinaries = ({ settings, stage }: DeployPayload): LibraryUser[] =>
    stage.flatMap((file) => {
        const info = readOptionalElfInfo(file.abs);

        return info?.machine === elfMachineFor(settings.arch.node)
            ? [{ name: file.rel, sharedLibraries: info.needed, failure: "the flatpak cannot load that file" }]
            : [];
    });

/**
 * Warns about each shared library that the app's `libraries` or its packaged binaries load and that neither the
 * installed runtime nor the package provides. It checks nothing while the runtime is not installed, or when a base
 * application or the app's own modules may provide what the runtime lacks.
 */
const warnMissingLibraries = (payload: DeployPayload): void => {
    const { settings, stage } = payload;
    const { base, modules = [] } = settings.deploy.flatpak ?? {};
    const runtime = runtimeLabelFor(settings);
    const location = base === undefined && modules.length === 0 ? findFlatpakRef(runtime) : null;

    if (location === null) {
        return;
    }

    const provided = new Set([...sharedLibrariesIn(location, settings), ...stage.map((file) => basename(file.rel))]);

    for (const { name, sharedLibraries, failure } of [...listedLibraries(settings), ...stagedBinaries(payload)]) {
        for (const missing of sharedLibraries.filter((sharedLibrary) => !provided.has(sharedLibrary))) {
            warn(
                `${runtime} provides no ${missing} for ${name}, so ${failure}. ` +
                    "Build it in `deploy.flatpak.modules`.",
            );
        }
    }
};

export { warnMissingLibraries };
