import { GLITTER_VERSION, resolveGlitter, resolveGlitterGir } from "@gtkx/utils";
import { join } from "node:path";
import type { Config } from "./config.ts";

const resolveGlitterVersion = (config: Config): string | null =>
    config.future?.v3UseGlitter === true ? (config.glitter?.version ?? GLITTER_VERSION) : null;

/**
 * The Node.js arguments that load a project's Glitter into a process before anything opens GTK. They are empty for a
 * project that uses the system's libraries.
 *
 * @throws If the release of Glitter cannot be downloaded or has no build for this architecture.
 */
const resolveGlitterArgs = async (config: Config): Promise<string[]> => {
    const version = resolveGlitterVersion(config);

    return version === null ? [] : ["--require", join(await resolveGlitter(version, process.arch), "glitter.node")];
};

/**
 * The directory that holds the GIR files of a project's Glitter, as a search path. It is empty for a project that uses
 * the system's libraries.
 *
 * @throws If the release of Glitter cannot be downloaded or has no build for this architecture.
 */
const resolveGlitterGirPath = async (config: Config): Promise<string[]> => {
    const version = resolveGlitterVersion(config);

    return version === null ? [] : [await resolveGlitterGir(version)];
};

export { resolveGlitterArgs, resolveGlitterGirPath };
