import { warn } from "@gtkx/utils";
import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { DeployPayload, DeploySettings } from "../types.js";
import { isSchemaDeclared, schemaFilesIn } from "../../settings/installed.js";
import { glitterSchemaFiles } from "../glitter.js";
import { SHARE_SCHEMAS, sharedSchemaFiles } from "../payload/schemas.js";
import { type LibraryUser, listedLibraries, stagedBinaries } from "../shared-libraries.js";
import { findFlatpakRef } from "../tools.js";
import { runtimeLabelFor } from "./flatpak-manifest.js";

const sharedLibrariesIn = (location: string, settings: DeploySettings): string[] =>
    ["lib", "lib64", `lib/${settings.arch.flatpak}-linux-gnu`]
        .map((dir) => join(location, "files", dir))
        .filter(existsSync)
        .flatMap((dir) => readdirSync(dir));

const warnMissingLibraries = (runtime: string, provided: Set<string>, users: LibraryUser[], failure: string): void => {
    for (const { name, sharedLibraries } of users) {
        for (const missing of sharedLibraries.filter((sharedLibrary) => !provided.has(sharedLibrary))) {
            warn(
                `${runtime} provides no ${missing} for ${name}, so ${failure}. ` +
                    "Build it in `deploy.flatpak.modules`.",
            );
        }
    }
};

const warnMissingSchemas = (runtime: string, location: string, { settings, stage }: DeployPayload): void => {
    const provided = [
        ...schemaFilesIn(join(location, "files", SHARE_SCHEMAS)),
        ...glitterSchemaFiles(settings),
        ...sharedSchemaFiles(stage),
    ];

    for (const id of settings.settingsSchemas.filter((schema) => !isSchemaDeclared(provided, schema))) {
        warn(
            `${runtime} provides no GSettings schema ${id}, so ${settings.name} fails to read it in the flatpak. ` +
                "Build the package that ships it in `deploy.flatpak.modules`.",
        );
    }
};

const warnMissingFromRuntime = (payload: DeployPayload): void => {
    const { settings, stage } = payload;
    const { base, modules = [] } = settings.deploy.flatpak ?? {};
    const runtime = runtimeLabelFor(settings);
    const location = base === undefined && modules.length === 0 ? findFlatpakRef(runtime) : null;

    if (location === null) {
        return;
    }

    const provided = new Set([...sharedLibrariesIn(location, settings), ...stage.map((file) => basename(file.rel))]);
    warnMissingLibraries(runtime, provided, listedLibraries(settings), "the flatpak fails to start");
    warnMissingLibraries(runtime, provided, stagedBinaries(settings, stage), "the flatpak cannot load that file");
    warnMissingSchemas(runtime, location, payload);
};

export { warnMissingFromRuntime };
