import { configCandidatePaths } from "@gtkx/config/internal";
import {
    findGlitterPackage,
    GLITTER_VERSION,
    isPathWithin,
    RUNTIME_FLAGS,
    sortStringsBy,
    sortStrings,
} from "@gtkx/utils";
import { existsSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import { findGirFile, getNamespace, listedLibraries } from "../gir/libraries.js";
import { BINDING_FLAGS } from "../gir/library.js";
import { SHARED_LIBRARY_SEPARATOR } from "../gir/typelib.js";
import { readJsonFile } from "../json.js";
import { readGeneratedLibraries } from "./gi/generated-libraries.js";
import {
    PROJECT_FUTURE_FILENAME,
    PROJECT_LIBRARIES_FILENAME,
    publishedStoreDir,
    type StoreOptions,
    storeRoot,
    writeFileIfChanged,
} from "./store-fs.js";

type SharedProject = z.infer<typeof sharedProjectSchema>;
type GiStore = Pick<StoreOptions, "storeDir">;
type ResolvesStore = (root: string) => boolean;
type SharedStore = { libraries: string[]; projects: [string, SharedProject][] };

type SharingOptions = {
    resolvesStore: ResolvesStore;
    configured: [string, SharedProject][];
    isForced: boolean;
};

const sharedProjectSchema = z.object({
    configFile: z.string().optional(),
    libraries: z.array(z.string()),
    girPath: z.array(z.string()),
    future: z.record(z.enum(BINDING_FLAGS), z.boolean()),
    runtimeFuture: z.record(z.enum(RUNTIME_FLAGS), z.boolean()),
    jsx: z.string().nullable(),
    hasGenerated: z.boolean().default(true),
});

const sharedStoreSchema = z.object({
    projects: z.record(z.string(), sharedProjectSchema),
    inputFiles: z.array(z.string()).optional(),
});

const PROJECTS_FILENAME = "projects.json";

const sharedStoreDir = (storeDir: string): string => join(dirname(storeDir), `.${basename(storeDir)}-store`);

const readSharedStore = (storeDir: string): z.infer<typeof sharedStoreSchema> =>
    sharedStoreSchema.safeParse(readJsonFile(join(sharedStoreDir(storeDir), PROJECTS_FILENAME))).data ?? {
        projects: {},
    };

const resolveRecorded = (storeDir: string, path: string): string => resolve(storeRoot({ storeDir }), path);

const mapProjectPaths = (
    [root, project]: [string, SharedProject],
    mapPath: (path: string) => string,
): [string, SharedProject] => [
    mapPath(root),
    {
        ...project,
        configFile: project.configFile === undefined ? undefined : mapPath(project.configFile),
        girPath: project.girPath.map(mapPath),
    },
];

const readSharedProjects = (storeDir: string): [string, SharedProject][] =>
    Object.entries(readSharedStore(storeDir).projects).map((project) =>
        mapProjectPaths(project, (path) => resolveRecorded(storeDir, path)),
    );

const isPresent = (root: string, { configFile }: SharedProject): boolean =>
    (configFile === undefined ? [join(root, "package.json")] : [configFile, ...configCandidatePaths(root)]).some(
        existsSync,
    );

const otherProjects = (storeDir: string, owner: string, resolvesStore: ResolvesStore): [string, SharedProject][] =>
    readSharedProjects(storeDir).filter(
        ([root, project]) => project.hasGenerated && root !== owner && isPresent(root, project) && resolvesStore(root),
    );

const sharingError = (storeDir: string, other: string, difference: string): Error =>
    new Error(
        `Cannot share the generated store in ${dirname(storeDir)} with ${other}: ${difference}. Projects that ` +
            "resolve the same store, such as the apps of a pnpm workspace, generate one set of bindings. Align the " +
            "projects, then run gtkx codegen again. `gtkx codegen --force` leaves out the projects that differ, and " +
            "they join again when they next generate bindings.",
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

const shareStore = (storeDir: string, sharing: [string, SharedProject], options: SharingOptions): SharedStore => {
    const [owner] = sharing;
    const recorded = new Map(otherProjects(storeDir, owner, options.resolvesStore));
    const projects = [sharing];

    for (const [other, required] of new Map([...recorded, ...options.configured])) {
        const difference = projects
            .map((project) => describeDifference(project, [other, required]))
            .find((found) => found !== null);

        if (difference === undefined) {
            projects.push([other, { ...required, hasGenerated: recorded.has(other) }]);
        } else if (!options.isForced && recorded.has(other)) {
            throw sharingError(storeDir, other, difference);
        }
    }

    return sharedStoreFor(projects);
};

const sharedStoreFor = (projects: [string, SharedProject][]): SharedStore => ({
    libraries: sortStrings(new Set(projects.flatMap(([, required]) => required.libraries))),
    projects,
});

const leaveOutUninstalled = ({ projects }: SharedStore, owner: string | undefined, girPath: string[]): SharedStore =>
    sharedStoreFor(
        projects.filter(
            ([root, { libraries }]) =>
                root === owner || libraries.every((library) => findGirFile(library, girPath) !== undefined),
        ),
    );

const sharedLibrariesFor = (project: SharedProject, sharedLibraries: Record<string, string[]>): string[] =>
    listedLibraries(project.libraries)
        .map((library) => (sharedLibraries[library] ?? []).join(SHARED_LIBRARY_SEPARATOR))
        .filter((candidates) => candidates.length > 0);

const registerSharedProjects = (gi: GiStore, projects: [string, SharedProject][], inputFiles: string[]): void => {
    const directory = storeRoot(gi);
    const projectDir = dirname(dirname(dirname(directory)));
    const portable = (path: string): string => (isPathWithin(projectDir, path) ? relative(directory, path) : path);

    const store = {
        projects: Object.fromEntries(projects.map((project) => mapProjectPaths(project, portable))),
        inputFiles: inputFiles.map(portable),
    };

    writeFileIfChanged(join(directory, PROJECTS_FILENAME), `${JSON.stringify(store, null, 2)}\n`);
};

const readGiStoreInputFiles = (storeDir: string): string[] =>
    (readSharedStore(storeDir).inputFiles ?? []).map((path) => resolveRecorded(storeDir, path));

const writeProjectRecords = (giDir: string, gi: GiStore, projects: [string, SharedProject][]): void => {
    const sharedLibraries = readGeneratedLibraries(giDir)?.sharedLibraries ?? {};
    const publishedDir = publishedStoreDir(gi, "gi");

    const roots = sortStringsBy(
        projects.map(([root, project]) => ({ root: relative(publishedDir, root), project })),
        ({ root }) => root,
    );

    const write = (filename: string, valueFor: (project: SharedProject) => unknown): void => {
        const record = Object.fromEntries(roots.map(({ root, project }) => [root, valueFor(project)]));
        writeFileIfChanged(join(giDir, filename), `${JSON.stringify(record, null, 2)}\n`);
    };

    write(PROJECT_LIBRARIES_FILENAME, (project) => sharedLibrariesFor(project, sharedLibraries));
    write(PROJECT_FUTURE_FILENAME, ({ runtimeFuture }) => runtimeFuture);
};

const sharedProjectRoots = (storeDir: string, owner: string, resolvesStore: ResolvesStore): string[] =>
    otherProjects(storeDir, owner, resolvesStore).map(([root]) => root);

const readSharedProject = (storeDir: string, owner: string): SharedProject | undefined =>
    readSharedProjects(storeDir).find(([root]) => root === owner)?.[1];

export {
    leaveOutUninstalled,
    readGiStoreInputFiles,
    readSharedProject,
    registerSharedProjects,
    shareStore,
    sharedProjectRoots,
    writeProjectRecords,
    type SharedProject,
    type SharedStore,
};
