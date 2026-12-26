import { loadConfig } from "@gtkx/config";
import { configCandidatePaths, isGlitterEnabled, LIBRARY_APPLICATION_ID } from "@gtkx/config/internal";
import { errorMessage, findGlitterPackage, GLITTER_PACKAGE, warn } from "@gtkx/utils";
import { existsSync } from "node:fs";
import { ALL_FIELDS } from "../internal/linked-packages.js";
import { dependencyNames, readManifest } from "./manifest.js";
import type { Workspace } from "./workspace.js";

/**
 * Whether the configuration of the package at `directory` turns Glitter on. An upgrade can be what makes a
 * configuration valid, so one that does not load is reported and counts as leaving Glitter off.
 */
const usesGlitter = async (directory: string): Promise<boolean> => {
    if (!configCandidatePaths(directory).some(existsSync)) {
        return false;
    }

    try {
        const { config } = await loadConfig(directory, {
            defaultApplicationId: LIBRARY_APPLICATION_ID,
            shouldWarnGraduatedFuture: false,
        });

        return isGlitterEnabled(config);
    } catch (error) {
        warn(`upgrade: cannot tell whether ${directory} needs ${GLITTER_PACKAGE}: ${errorMessage(error)}`);

        return false;
    }
};

const hasGlitter = (directory: string): boolean =>
    findGlitterPackage(directory) !== null ||
    dependencyNames(readManifest(directory), ALL_FIELDS).includes(GLITTER_PACKAGE);

/** Lists the packages of the workspace whose configuration turns Glitter on and that do not have it from npm. */
const findPackagesWithoutGlitter = async ({ members }: Workspace): Promise<string[]> => {
    const missing = members.filter((member) => !hasGlitter(member));
    const isUsed = await Promise.all(missing.map(usesGlitter));

    return missing.filter((_, index) => isUsed[index]);
};

export { findPackagesWithoutGlitter };
