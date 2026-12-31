import { configCandidatePaths } from "@gtkx/config/internal";
import { findGlitterPackage, GLITTER_VERSION, RUNTIME_FLAGS, sortStrings } from "@gtkx/utils";
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { getNamespace, listedLibraries } from "../gir/libraries.js";
import { BINDING_FLAGS } from "../gir/library.js";
import { SHARED_LIBRARY_SEPARATOR } from "../gir/typelib.js";
import { readJsonFile } from "../json.js";
import { readGeneratedLibraries } from "./gi/generated-libraries.js";
import { writeFileIfChanged } from "./store-fs.js";

type SharedProject = z.infer<typeof sharedProjectSchema>;
type ResolvesStore = (root: string) => boolean;
type SharedStore = { libraries: string[]; projects: [string, SharedProject][] };

const sharedProjectSchema = z.object({
    configFile: z.string().optional(),
    libraries: z.array(z.string()),
    girPath: z.array(z.string()),
    future: z.record(z.enum(BINDING_FLAGS), z.boolean()),
    runtimeFuture: z.record(z.enum(RUNTIME_FLAGS), z.boolean()),
    jsx: z.string().nullable(),
});

const sharedProjectsSchema = z.object({ projects: z.record(z.string(), sharedProjectSchema) });
const PROJECTS_FILENAME = "projects.json";
const PROJECT_LIBRARIES_FILENAME = "project-libraries.json";
const PROJECT_FUTURE_FILENAME = "project-future.json";

const sharedProjectsPath = (storeDir: string): string =>
    join(dirname(storeDir), `.${basename(storeDir)}-store`, PROJECTS_FILENAME);

const readSharedProjects = (storeDir: string): Record<string, SharedProject> =>
    sharedProjectsSchema.safeParse(readJsonFile(sharedProjectsPath(storeDir))).data?.projects ?? {};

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

const shareStore = (
    storeDir: string,
    sharing: [string, SharedProject],
    resolvesStore: ResolvesStore,
    isForced: boolean,
): SharedStore => {
    const [owner] = sharing;
    const projects = [sharing];

    for (const [other, required] of otherProjects(storeDir, owner, resolvesStore)) {
        const difference = describeDifference(sharing, [other, required]);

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

const registerSharedProjects = (storeDir: string, projects: [string, SharedProject][]): void => {
    const path = sharedProjectsPath(storeDir);
    mkdirSync(dirname(path), { recursive: true });
    writeFileIfChanged(path, `${JSON.stringify({ projects: Object.fromEntries(projects) }, null, 2)}\n`);
};

const writeProjectLibraries = (giDir: string, projects: [string, SharedProject][]): void => {
    const sharedLibraries = readGeneratedLibraries(giDir)?.sharedLibraries ?? {};
    const roots = new Map(projects.map(([root, project]) => [root, sharedLibrariesFor(project, sharedLibraries)]));
    const libraries = Object.fromEntries(sortStrings(roots.keys()).map((root) => [root, roots.get(root)]));
    writeFileIfChanged(join(giDir, PROJECT_LIBRARIES_FILENAME), `${JSON.stringify(libraries, null, 2)}\n`);
};

const writeProjectFuture = (giDir: string, projects: [string, SharedProject][]): void => {
    const roots = new Map(projects.map(([root, { runtimeFuture }]) => [root, runtimeFuture]));
    const future = Object.fromEntries(sortStrings(roots.keys()).map((root) => [root, roots.get(root)]));
    writeFileIfChanged(join(giDir, PROJECT_FUTURE_FILENAME), `${JSON.stringify(future, null, 2)}\n`);
};

const sharedProjectRoots = (storeDir: string, owner: string, resolvesStore: ResolvesStore): string[] =>
    otherProjects(storeDir, owner, resolvesStore).map(([root]) => root);

const readSharedProject = (storeDir: string, owner: string): SharedProject | undefined =>
    readSharedProjects(storeDir)[owner];

export {
    PROJECT_FUTURE_FILENAME,
    PROJECT_LIBRARIES_FILENAME,
    readSharedProject,
    registerSharedProjects,
    shareStore,
    sharedProjectRoots,
    writeProjectFuture,
    writeProjectLibraries,
    type SharedProject,
    type SharedStore,
};
