import { findGlitterPackage, GLITTER_VERSION, sortStrings } from "@gtkx/utils";
import { configCandidatePaths } from "@gtkx/config/internal";
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { getNamespace, listedLibraries } from "../gir/libraries.js";
import { BINDING_FLAGS } from "../gir/library.js";
import { SHARED_LIBRARY_SEPARATOR } from "../gir/typelib.js";
import { readJsonFile } from "../json.js";
import { readGeneratedLibraries } from "./gi/generated-libraries.js";
import { writeFileIfChanged } from "./store-fs.js";

const sharedProjectSchema = z.object({
    configFile: z.string().optional(),
    libraries: z.array(z.string()),
    girPath: z.array(z.string()),
    future: z.record(z.enum(BINDING_FLAGS), z.boolean()),
    jsx: z.string().nullable(),
});

const sharedProjectsSchema = z.object({ projects: z.record(z.string(), sharedProjectSchema) });

/** What one project needs from a store it may share with other projects. */
type SharedProject = z.infer<typeof sharedProjectSchema>;

const PROJECTS_FILENAME = "projects.json";

/** The file of a generated `@gtkx/gi` package that lists the shared libraries each project's processes open. */
const PROJECT_LIBRARIES_FILENAME = "project-libraries.json";

const sharedProjectsPath = (storeDir: string): string =>
    join(dirname(storeDir), `.${basename(storeDir)}-store`, PROJECTS_FILENAME);

const readSharedProjects = (storeDir: string): Record<string, SharedProject> =>
    sharedProjectsSchema.safeParse(readJsonFile(sharedProjectsPath(storeDir))).data?.projects ?? {};

/** Whether the project at `root` resolves the store, rather than one beside its own runtime or renderer copy. */
type ResolvesStore = (root: string) => boolean;

const isPresent = (root: string, { configFile }: SharedProject): boolean =>
    (configFile === undefined ? [join(root, "package.json")] : [configFile, ...configCandidatePaths(root)]).some(
        existsSync,
    );

const otherProjects = (storeDir: string, owner: string, resolvesStore: ResolvesStore): [string, SharedProject][] =>
    Object.entries(readSharedProjects(storeDir)).filter(
        ([root, project]) => root !== owner && isPresent(root, project) && resolvesStore(root),
    );

const sharingError = (storeDir: string, other: string, difference: string): Error =>
    new Error(
        `Cannot share the generated store in ${dirname(storeDir)} with ${other}: ${difference}. Projects that ` +
            "resolve the same store, such as the apps of a pnpm workspace, generate one set of bindings. Align the " +
            "projects, then run gtkx codegen again; after changing them all, `gtkx codegen --force` regenerates " +
            "for this project alone and the others join again when they next generate bindings.",
    );

const conflictingLibrary = (project: SharedProject, required: SharedProject): string | null => {
    const namespaces: Map<string, string> = new Map(
        project.libraries.map((library) => [getNamespace(library), library]),
    );

    for (const library of required.libraries) {
        const current = namespaces.get(getNamespace(library));

        if (current !== undefined && current !== library) {
            return `the projects bind ${current} and ${library}`;
        }
    }

    return null;
};

const glitterVersionFor = (root: string): string => findGlitterPackage(root)?.version ?? GLITTER_VERSION;

const describeDifference = (
    [root, project]: [string, SharedProject],
    [other, required]: [string, SharedProject],
): string | null => {
    const flag = BINDING_FLAGS.find((name) => required.future[name] !== project.future[name]);

    if (flag === "v3UseGlitter") {
        return "only one of the projects uses Glitter (`glitter` or `future.v3UseGlitter`)";
    }

    if (flag !== undefined) {
        return `only one of the projects sets \`future.${flag}\``;
    }

    if (JSON.stringify(required.girPath) !== JSON.stringify(project.girPath)) {
        return "the projects search different GIR directories (`girPath`)";
    }

    if (project.future.v3UseGlitter && glitterVersionFor(other) !== glitterVersionFor(root)) {
        return `the projects use Glitter ${glitterVersionFor(root)} and ${glitterVersionFor(other)} (\`@gtkx/glitter\`)`;
    }

    if ((required.jsx === null) !== (project.jsx === null)) {
        return "only one of the projects uses @gtkx/react";
    }

    if (required.jsx !== project.jsx) {
        return "the projects configure different `elements`";
    }

    return conflictingLibrary(project, required);
};

/** The projects a store is shared by and the libraries it has to provide for all of them. */
type SharedStore = { libraries: string[]; projects: [string, SharedProject][] };

/**
 * Resolves what a store has to provide for the project and the others that share it: the union of their libraries. A
 * recorded project counts while it has a configuration file, or a `package.json` when it was recorded without one, and
 * while it still resolves the store.
 *
 * @param isForced Leaves out the other projects whose requirements conflict instead of failing.
 * @throws If another project that shares the store needs a different GIR search path, release of Glitter, `future` flag
 * that changes the bindings, element configuration or React support, or binds another version of a namespace, unless
 * `isForced` is set.
 */
const shareStore = (
    storeDir: string,
    owner: string,
    resolvesStore: ResolvesStore,
    project: SharedProject,
    isForced: boolean,
): SharedStore => {
    const projects: [string, SharedProject][] = [[owner, project]];

    for (const [other, required] of otherProjects(storeDir, owner, resolvesStore)) {
        const difference = describeDifference([owner, project], [other, required]);

        if (difference === null) {
            projects.push([other, required]);
        } else if (!isForced) {
            throw sharingError(storeDir, other, difference);
        }
    }

    const libraries = new Set(projects.flatMap(([, required]) => required.libraries));

    return { libraries: sortStrings(libraries), projects };
};

const sharedLibrariesFor = (project: SharedProject, sharedLibraries: Record<string, string[]>): string[] =>
    listedLibraries(project.libraries)
        .map((library) => (sharedLibraries[library] ?? []).join(SHARED_LIBRARY_SEPARATOR))
        .filter((candidates) => candidates.length > 0);

/** Records what each project needs from the store it shares. */
const registerSharedProjects = (storeDir: string, projects: [string, SharedProject][]): void => {
    const path = sharedProjectsPath(storeDir);
    mkdirSync(dirname(path), { recursive: true });
    writeFileIfChanged(path, `${JSON.stringify({ projects: Object.fromEntries(projects) }, null, 2)}\n`);
};

/** Lists in a generated `@gtkx/gi` package the shared libraries that each project's processes open. */
const writeProjectLibraries = (giDir: string, projects: [string, SharedProject][]): void => {
    const sharedLibraries = readGeneratedLibraries(giDir)?.sharedLibraries ?? {};
    const roots = new Map(projects.map(([root, project]) => [root, sharedLibrariesFor(project, sharedLibraries)]));
    const libraries = Object.fromEntries(sortStrings(roots.keys()).map((root) => [root, roots.get(root)]));
    writeFileIfChanged(join(giDir, PROJECT_LIBRARIES_FILENAME), `${JSON.stringify(libraries, null, 2)}\n`);
};

/** Roots of the other live projects recorded as sharing the store at `storeDir` that still resolve it. */
const sharedProjectRoots = (storeDir: string, owner: string, resolvesStore: ResolvesStore): string[] =>
    otherProjects(storeDir, owner, resolvesStore).map(([root]) => root);

/** What the project at `owner` recorded it needs from the store at `storeDir`, or undefined before it generates. */
const readSharedProject = (storeDir: string, owner: string): SharedProject | undefined =>
    readSharedProjects(storeDir)[owner];

export {
    PROJECT_LIBRARIES_FILENAME,
    readSharedProject,
    registerSharedProjects,
    shareStore,
    sharedProjectRoots,
    writeProjectLibraries,
    type SharedProject,
};
