import type { Config } from "@gtkx/config";
import { resolveGlitterDirs, resolveGlitterLibraries } from "@gtkx/config/internal";
import { isPathWithin, sortStrings } from "@gtkx/utils";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { DeployArchName } from "./types.js";
import { GLITTER_LOADER_PATH } from "../vite-plugins/native.js";

type GlitterRelease = {
    dir: string;
    version: string;
    libraries: string[];
    relations: z.infer<typeof packageRelationsSchema>[];
    notices: string[];
};

const INTROSPECTION_DIRS = ["share/gir-1.0", "lib/girepository-1.0"];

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

/** Lists the directories in which the files at `paths` hold a copy of Glitter, whether the app uses Glitter or not. */
const findGlitterCopies = (paths: string[]): string[] =>
    paths.filter((path) => path.endsWith(`/${GLITTER_LOADER_PATH}`)).map(dirname);

/**
 * Lists the directories in which the files at `paths` hold a copy of Glitter: the app's own, and that of each helper
 * command. It lists none for an app that uses the system's GTK, which has no release in `glitter`.
 */
const glitterCopies = (glitter: GlitterRelease[], paths: string[]): string[] =>
    glitter.length === 0 ? [] : findGlitterCopies(paths);

/** Tells whether `path` is a GIR file or typelib of one of `copies` of Glitter. No packaged program loads these. */
const isGlitterIntrospection = (copies: string[], path: string): boolean =>
    copies.some((copy) => INTROSPECTION_DIRS.some((dir) => isPathWithin(join(copy, dir), path)));

export { findGlitterCopies, type GlitterRelease, glitterCopies, isGlitterIntrospection, resolveGlitterReleases };
