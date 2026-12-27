import { type ApiReference, loadApiReference, mergeOmittedProps, resolveLibraries } from "@gtkx/codegen";
import { readBuiltinElementsForDocs, resolveProjectGirPath } from "@gtkx/codegen/internal";
import { loadConfig } from "@gtkx/config";
import { mergeControlledProps } from "@gtkx/config/elements";
import {
    configCandidatePaths,
    configDependenciesFor,
    LIBRARY_APPLICATION_ID,
    resolveAcceptedChildTypes,
    resolveControlledProps,
    resolveElementProps,
    resolveFuture,
    resolveLazyElements,
    resolveOmittedProps,
} from "@gtkx/config/internal";
import { errorMessage } from "@gtkx/utils";
import { createBirpc } from "birpc";
import { statSync } from "node:fs";
import { parentPort } from "node:worker_threads";

type ReferenceApi = Pick<
    ApiReference,
    "lookup" | "namespaceOverview" | "namespaces" | "overview" | "search" | "symbolNames"
>;

/** What the worker answers: the methods of a project's API reference, after the root of the project to document. */
type ReferenceFunctions = {
    [Method in keyof ReferenceApi]: (
        root: string,
        ...args: Parameters<ReferenceApi[Method]>
    ) => Promise<ReturnType<ReferenceApi[Method]>>;
};

type WatchedFile = {
    path: string;
    mtimeMs: number;
    size: number;
};

type LoadedReference = {
    reference: ApiReference;
    watched: WatchedFile[];
};

type CacheEntry = {
    pending: Promise<LoadedReference>;
    verifiedAt: number;
    failedAt: number | undefined;
};

type ReferenceCache = Map<string, CacheEntry>;

if (parentPort === null) {
    throw new Error("reference-worker must run in a worker thread");
}

const port = parentPort;
const cache: ReferenceCache = new Map();
const FRESHNESS_INTERVAL_MS = 2000;
const FAILURE_RETRY_MS = 5000;

const watchFile = (path: string): WatchedFile => {
    try {
        const stats = statSync(path);

        return { path, mtimeMs: stats.mtimeMs, size: stats.size };
    } catch {
        return { path, mtimeMs: -1, size: -1 };
    }
};

const isFresh = (loaded: LoadedReference): boolean =>
    loaded.watched.every((file) => {
        const current = watchFile(file.path);

        return current.mtimeMs === file.mtimeMs && current.size === file.size;
    }) && loaded.reference.hasFreshInputs();

const loadReference = async (requestedRoot: string): Promise<LoadedReference> => {
    const loaded = await loadConfig(requestedRoot, { defaultApplicationId: LIBRARY_APPLICATION_ID });
    const { config, root } = loaded;

    if (config.codegen === false) {
        throw new Error(
            `codegen is disabled for the project at ${root}, so there are no generated bindings to document. ` +
                "Remove `codegen: false` from gtkx.config.ts to use the API reference, or set the `projectRoot` " +
                "argument at another project.",
        );
    }

    const girPath = await resolveProjectGirPath(config, root);

    if (girPath.length === 0) {
        throw new Error(
            "No GIR search paths available. Install gobject-introspection " +
                "(Linux: `sudo dnf install gobject-introspection-devel` or `sudo apt install libgirepository1.0-dev`), " +
                "or set `girPath` in gtkx.config.ts.",
        );
    }

    const libraries = resolveLibraries(config.libraries);
    const builtin = await readBuiltinElementsForDocs();

    const reference = loadApiReference({
        libraries,
        girPath,
        resolveFrom: root,
        props: { ...builtin.props, ...resolveElementProps(config.elements, root) },
        omittedProps: mergeOmittedProps(builtin.omittedProps, resolveOmittedProps(config.elements)),
        lazyElements: [...builtin.lazyElements, ...resolveLazyElements(config.elements)],
        controlledProps: mergeControlledProps(builtin.controlledProps, resolveControlledProps(config.elements)),
        acceptedChildTypes: { ...builtin.acceptedChildTypes, ...resolveAcceptedChildTypes(config.elements) },
        future: resolveFuture(config),
    });

    const watched = [
        ...new Set([...configDependenciesFor(loaded), ...configCandidatePaths(root), ...reference.inputFiles]),
    ].map(watchFile);

    return { reference, watched };
};

/** Keeps only the message of a failed load: a configuration file can throw an error that cannot be cloned to a thread. */
const throwMessage = (error: unknown): never => {
    throw new Error(errorMessage(error));
};

const startLoad = (root: string): CacheEntry => {
    const entry: CacheEntry = {
        pending: loadReference(root).catch(throwMessage),
        verifiedAt: Date.now(),
        failedAt: undefined,
    };

    void entry.pending.catch(() => {
        entry.failedAt = Date.now();
    });

    cache.set(root, entry);

    return entry;
};

const isRetryDue = (entry: CacheEntry): boolean =>
    entry.failedAt !== undefined && Date.now() - entry.failedAt >= FAILURE_RETRY_MS;

const resolveEntry = (root: string): CacheEntry => {
    const entry = cache.get(root) ?? startLoad(root);

    return isRetryDue(entry) ? startLoad(root) : entry;
};

const revalidate = (root: string, entry: CacheEntry): CacheEntry => {
    const current = cache.get(root);

    return current === undefined || current === entry ? startLoad(root) : current;
};

const currentReference = async (root: string): Promise<ApiReference> => {
    const entry = resolveEntry(root);
    const loaded = await entry.pending;

    if (Date.now() - entry.verifiedAt < FRESHNESS_INTERVAL_MS) {
        return loaded.reference;
    }

    if (isFresh(loaded)) {
        entry.verifiedAt = Date.now();

        return loaded.reference;
    }

    return (await revalidate(root, entry).pending).reference;
};

const referenceFunctions: ReferenceFunctions = {
    lookup: async (root, ...args) => (await currentReference(root)).lookup(...args),
    namespaceOverview: async (root, ...args) => (await currentReference(root)).namespaceOverview(...args),
    namespaces: async (root) => (await currentReference(root)).namespaces(),
    overview: async (root) => (await currentReference(root)).overview(),
    search: async (root, ...args) => (await currentReference(root)).search(...args),
    symbolNames: async (root, ...args) => (await currentReference(root)).symbolNames(...args),
};

createBirpc(referenceFunctions, {
    post: (data) => port.postMessage(data),
    on: (listener) => port.on("message", listener),
});

export type { ReferenceApi, ReferenceFunctions };
