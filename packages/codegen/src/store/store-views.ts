import { randomUUID } from "node:crypto";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import { getNamespace } from "../gir/libraries.js";
import { readJsonFile } from "../json.js";
import { type NamespaceIncludes, readNamespaceIncludes } from "./gi/namespace-includes.js";
import { resolvesStoreIn } from "./resolve-store.js";
import { readSharedProject, type SharedProject } from "./shared-store.js";
import { realpathOrNull, type StoreOptions, symlinkRelative } from "./store-fs.js";

type ViewedStore = Pick<StoreOptions, "storeDir" | "linkDir">;

type NamespaceView = { storeDir: string; viewDir: string; namespaces: Set<string> };

const storeManifestSchema = z.looseObject({ name: z.string(), exports: z.record(z.string(), z.unknown()) });

const SCOPE = "@gtkx";
const VIEW_DIR = ".gtkx";
const MANIFEST_FILENAME = "package.json";
const MANIFEST_EXPORT = `./${MANIFEST_FILENAME}`;
const STUB_FILENAME = "index.d.ts";

const canonicalPath = (path: string): string => realpathOrNull(path) ?? resolve(path);

const projectNodeModules = (projectRoot: string): string => canonicalPath(join(projectRoot, "node_modules"));

const viewDirIn = (nodeModules: string, store: ViewedStore): string | null => {
    const viewDir = join(nodeModules, VIEW_DIR, basename(store.storeDir));
    const isOwnStore = nodeModules === canonicalPath(dirname(dirname(store.storeDir)));

    return isOwnStore || canonicalPath(viewDir) === canonicalPath(store.storeDir) ? null : viewDir;
};

/**
 * Where a project keeps its view of a store written into another `node_modules`, such as the root of a pnpm
 * workspace: `.gtkx/gi` or `.gtkx/jsx` in the real directory of its own `node_modules`, the paths a single
 * project's store takes, which package managers leave alone on install. Null when the store was written into the
 * project's own `node_modules`, whose link then exposes the whole store.
 */
const storeViewDir = (projectRoot: string, store: ViewedStore): string | null =>
    viewDirIn(projectNodeModules(projectRoot), store);

const viewLinkDir = (nodeModules: string, store: ViewedStore): string =>
    join(nodeModules, SCOPE, basename(store.linkDir));

const isViewLinked = (linkDir: string, viewDir: string): boolean =>
    lstatSync(linkDir, { throwIfNoEntry: false })?.isSymbolicLink() === true &&
    readlinkSync(linkDir) === relative(dirname(linkDir), viewDir);

const linkView = (linkDir: string, viewDir: string): void => {
    if (isViewLinked(linkDir, viewDir)) {
        return;
    }

    if (lstatSync(linkDir, { throwIfNoEntry: false })?.isDirectory() === true) {
        rmSync(linkDir, { recursive: true });
    }

    symlinkRelative(linkDir, viewDir);
};

const viewNamespaces = (includes: NamespaceIncludes, libraries: string[]): Set<string> => {
    const namespaces: Set<string> = new Set();
    const pending = libraries.map((library) => getNamespace(library).toLowerCase());

    for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
        if (!namespaces.has(directory)) {
            namespaces.add(directory);
            pending.push(...(includes[directory] ?? []));
        }
    }

    return namespaces;
};

const stubSource = (specifier: string): string =>
    "/**\n" +
    ` * ${specifier} is not available to this project: the GIR library it binds is missing from \`libraries\` in\n` +
    " * gtkx.config.ts, although another project sharing the generated bindings declares it.\n" +
    " */\n" +
    "export {};\n";

const writeFileIfChanged = (path: string, content: string): void => {
    if (existsSync(path) && readFileSync(path, "utf8") === content) {
        return;
    }

    const temporary = join(dirname(path), `.${basename(path)}.${String(process.pid)}-${randomUUID()}`);
    writeFileSync(temporary, content);
    renameSync(temporary, path);
};

const linkNamespace = (view: NamespaceView, directory: string): void => {
    const path = join(view.viewDir, directory);
    const target = join(view.storeDir, directory);
    const entry = lstatSync(path, { throwIfNoEntry: false });

    if (entry?.isSymbolicLink() && readlinkSync(path) === relative(view.viewDir, target)) {
        return;
    }

    if (entry?.isDirectory()) {
        rmSync(path, { recursive: true });
    }

    symlinkRelative(path, target);
};

const isStubDir = (path: string): boolean =>
    lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true &&
    readdirSync(path).every((entry) => entry === STUB_FILENAME);

const writeStub = (view: NamespaceView, specifier: string, directory: string): void => {
    const path = join(view.viewDir, directory);

    if (!isStubDir(path)) {
        rmSync(path, { recursive: true, force: true });
    }

    mkdirSync(path, { recursive: true });
    writeFileIfChanged(join(path, STUB_FILENAME), stubSource(specifier));
};

const viewExport = (view: NamespaceView, name: string, key: string, target: unknown): unknown => {
    if (key === MANIFEST_EXPORT) {
        return target;
    }

    const directory = key.slice(2);

    if (view.namespaces.has(directory)) {
        linkNamespace(view, directory);

        return target;
    }

    writeStub(view, `${name}/${directory}`, directory);

    return { types: `./${directory}/${STUB_FILENAME}` };
};

const removeStaleEntries = (viewDir: string, exports: Record<string, unknown>): void => {
    for (const entry of readdirSync(viewDir)) {
        if (!entry.startsWith(".") && entry !== MANIFEST_FILENAME && !Object.hasOwn(exports, `./${entry}`)) {
            rmSync(join(viewDir, entry), { recursive: true, force: true });
        }
    }
};

const writeNamespaceView = (view: NamespaceView): void => {
    const manifest = storeManifestSchema.safeParse(readJsonFile(join(view.storeDir, MANIFEST_FILENAME))).data;

    if (manifest === undefined) {
        return;
    }

    if (lstatSync(view.viewDir, { throwIfNoEntry: false })?.isDirectory() !== true) {
        rmSync(view.viewDir, { recursive: true, force: true });
    }

    mkdirSync(view.viewDir, { recursive: true });
    const exports = Object.fromEntries(
        Object.entries(manifest.exports).map(([key, target]) => [key, viewExport(view, manifest.name, key, target)]),
    );
    writeFileIfChanged(join(view.viewDir, MANIFEST_FILENAME), `${JSON.stringify({ ...manifest, exports }, null, 2)}\n`);
    removeStaleEntries(view.viewDir, exports);
};

/**
 * Gives a `node_modules` whose projects share stores written into another `node_modules` a view of them: a package
 * exporting the namespaces of the projects' libraries and their GIR dependencies, linked to the shared bindings,
 * with declaration-only stubs for the other namespaces so the projects cannot import them.
 */
const writeStoreView = (gi: ViewedStore, jsx: ViewedStore | null, nodeModules: string, libraries: string[]): void => {
    const includes = readNamespaceIncludes(gi.storeDir);

    if (includes === null) {
        return;
    }

    const namespaces = viewNamespaces(includes, libraries);

    for (const store of jsx === null ? [gi] : [gi, jsx]) {
        const viewDir = viewDirIn(nodeModules, store);

        if (viewDir !== null) {
            writeNamespaceView({ storeDir: store.storeDir, viewDir, namespaces });
            linkView(viewLinkDir(nodeModules, store), viewDir);
        }
    }
};

/**
 * Updates the views of the projects sharing stores, after their bindings or the libraries they share changed.
 * Projects that reach one `node_modules`, such as through a symlink, share its view, which exports the libraries of
 * them all. A recorded project whose packages no longer resolve these stores keeps its own.
 */
const writeSharedStoreViews = (gi: ViewedStore, jsx: ViewedStore | null, projects: [string, SharedProject][]): void => {
    const storeNodeModules = dirname(dirname(gi.storeDir));
    const sharing = projects.filter(([root]) => resolvesStoreIn(root, storeNodeModules));

    for (const [nodeModules, group] of Map.groupBy(sharing, ([root]) => projectNodeModules(root))) {
        writeStoreView(
            gi,
            jsx,
            nodeModules,
            group.flatMap(([, project]) => project.libraries),
        );
    }
};

/** Restores a project's views of the stores it shares, and their links, when an install removed them. */
const ensureStoreViews = (owner: string, gi: ViewedStore, jsx: ViewedStore | null): void => {
    const nodeModules = projectNodeModules(owner);
    const views = (jsx === null ? [gi] : [gi, jsx]).flatMap((store) => {
        const viewDir = viewDirIn(nodeModules, store);

        return viewDir === null ? [] : [{ viewDir, linkDir: viewLinkDir(nodeModules, store) }];
    });
    const isMissing = views.some(({ viewDir }) => !existsSync(join(viewDir, MANIFEST_FILENAME)));
    const project = isMissing ? readSharedProject(gi.storeDir, owner) : undefined;

    if (project !== undefined) {
        writeStoreView(gi, jsx, nodeModules, project.libraries);

        return;
    }

    for (const { viewDir, linkDir } of views) {
        if (existsSync(join(viewDir, MANIFEST_FILENAME))) {
            linkView(linkDir, viewDir);
        }
    }
};

export { ensureStoreViews, storeViewDir, writeSharedStoreViews };
