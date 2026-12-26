import type { Config } from "@gtkx/config";
import { resolveGlitterDirs, resolveGlitterLibraries } from "@gtkx/config/internal";
import { sortStrings } from "@gtkx/utils";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { DeployArchName } from "./types.js";

type GlitterRelease = {
    dir: string;
    version: string;
    libraries: string[];
    relations: z.infer<typeof packageRelationsSchema>[];
    notices: string[];
};

const relationsSchema = z.object({ depends: z.array(z.string()), recommends: z.array(z.string()) });
const packageRelationsSchema = z.object({ deb: relationsSchema, rpm: relationsSchema });

/**
 * Reads the files that a release has for GTK and again for each library in an archive of its own, such as `depends.json`
 * and `depends-vte.json`.
 */
const readParts = (dir: string, name: string): string[] =>
    sortStrings(readdirSync(dir).filter((file) => file.startsWith(name))).map((file) =>
        readFileSync(join(dir, file), "utf8"),
    );

const readRelease = (dir: string, libraries: string[]): GlitterRelease => ({
    dir,
    version: readFileSync(join(dir, "VERSION"), "utf8").trim(),
    libraries,
    relations: readParts(dir, "depends").map((relations) => packageRelationsSchema.parse(JSON.parse(relations))),
    notices: readParts(dir, "NOTICE"),
});

const resolveGlitterReleases = async (
    config: Config,
    root: string,
    arch: DeployArchName,
): Promise<GlitterRelease[]> => {
    const dirs = await resolveGlitterDirs(config, root, arch);

    return dirs.map((dir) => readRelease(dir, resolveGlitterLibraries(config, root)));
};

export { type GlitterRelease, resolveGlitterReleases };
