import type { Config } from "@gtkx/config";
import { resolveGlitterDirs } from "@gtkx/config/internal";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { DeployArchName } from "./types.js";

type GlitterRelease = {
    dir: string;
    version: string;
    relations: z.infer<typeof packageRelationsSchema>;
};

const relationsSchema = z.object({ depends: z.array(z.string()), recommends: z.array(z.string()) });
const packageRelationsSchema = z.object({ deb: relationsSchema, rpm: relationsSchema });

const readRelease = (dir: string): GlitterRelease => ({
    dir,
    version: readFileSync(join(dir, "VERSION"), "utf8").trim(),
    relations: packageRelationsSchema.parse(JSON.parse(readFileSync(join(dir, "depends.json"), "utf8"))),
});

const resolveGlitterReleases = async (config: Config, arch: DeployArchName): Promise<GlitterRelease[]> => {
    const dirs = await resolveGlitterDirs(config, arch);

    return dirs.map(readRelease);
};

export { type GlitterRelease, resolveGlitterReleases };
