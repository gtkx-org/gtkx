import { API_MEMBER_KINDS, API_SYMBOL_KINDS, type ApiSymbol } from "@gtkx/codegen";
import { configCandidatePaths } from "@gtkx/config/internal";
import { errorMessage, normalizeError } from "@gtkx/utils";
import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type CallToolResult, ErrorCode, McpError, type ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import { type BirpcReturn, createBirpc } from "birpc";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import type { ReferenceApi, ReferenceFunctions } from "./reference-worker.js";
import { defineTool, textContent, textError, type Tool, type ToolArgs } from "./tool.js";

type ProjectReference = {
    [Method in keyof ReferenceApi]: (
        ...args: Parameters<ReferenceApi[Method]>
    ) => Promise<ReturnType<ReferenceApi[Method]>>;
};

type ReferenceWorker = {
    rpc: BirpcReturn<ReferenceFunctions>;
    thread: Worker;
};

type ProjectSource = "argument" | "workingDirectory" | "app";

type ResolvedProject = {
    root: string;
    source: ProjectSource;
};

type ScopedReference = ResolvedProject & {
    reference: ProjectReference;
};

type ReferenceProviderOptions = {
    getAppRoot: () => string | undefined;
    getWorkingDirectory?: () => string;
};

type ReferenceProvider = {
    get(projectRoot?: string): ScopedReference;
    close(): Promise<void>;
};

type SearchOptions = Parameters<ReferenceApi["search"]>[0];
type ResourceServer = Pick<McpServer, "registerResource">;

const PROJECT_SOURCE_LABELS: Record<ProjectSource, string> = {
    argument: "requested with `projectRoot`",
    workingDirectory: "found from the working directory",
    app: "taken from a connected app; pass `projectRoot` to document another project",
};

const SYMBOL_KIND = z.enum([...API_SYMBOL_KINDS, ...API_MEMBER_KINDS]);

const SYMBOL_DESCRIPTION =
    "Qualified symbol name (`Adw.Toast`, `Gtk.Orientation`, `GLib.idleAdd`), JSX element name (`AdwToast`), " +
    "bare symbol name when unambiguous (`Toast`), or a class, interface, record or enum member named after its " +
    "owner (`Gio.File.replaceContentsAsync`, `Gtk.Window.close-request`, `Gdk.RGBA.red`, " +
    "`Gtk.Orientation.HORIZONTAL`) or after the JSX element of its class (`AdwToast.title`), which returns only " +
    "that member's section. A member a class inherits resolves to the ancestor or interface that documents it.";

const PROJECT_ROOT_DESCRIPTION =
    "Directory of the GTKX project whose bindings to document, absolute or relative to the working directory. " +
    "Any directory inside the project works; its `gtkx.config.ts` decides the documented libraries. Omit to use " +
    "the project containing the working directory, falling back to a connected app's project.";

const projectRootShape = {
    projectRoot: z.string().optional().describe(PROJECT_ROOT_DESCRIPTION),
};

const listApiShape = {
    ...projectRootShape,
    namespace: z
        .string()
        .optional()
        .describe("Namespace to list (e.g. `Adw`, `Gtk`, `Gio`). Omit for an overview of all namespaces."),
};

const searchApiShape = {
    ...projectRootShape,
    query: z
        .string()
        .describe(
            "Case-insensitive substring of a symbol or member name, e.g. `headerbar`, `replaceContentsAsync` or " +
                "`close-request`. Include the owner, or the JSX element of a class, to list its members: " +
                "`Gio.File.replace` or `GtkButton.icon`.",
        ),
    namespace: z.string().optional().describe("Restrict matches to one namespace (e.g. `Adw`)."),
    kind: SYMBOL_KIND.optional().describe("Restrict matches to one symbol or member kind."),
    limit: z.number().int().min(1).optional().describe("Maximum number of results (default: 20)."),
};

const apiDocsShape = {
    ...projectRootShape,
    symbol: z.string().describe(SYMBOL_DESCRIPTION),
    kind: SYMBOL_KIND.optional().describe(
        "Disambiguate when several kinds share the name, such as a class and its JSX element, or a signal and a method.",
    ),
};

const hasConfigFile = (directory: string): boolean => configCandidatePaths(directory).some(existsSync);

const findProjectRoot = (start: string): string | undefined => {
    const current = resolve(start);
    const parent = dirname(current);

    if (hasConfigFile(current)) {
        return current;
    }

    return parent === current ? undefined : findProjectRoot(parent);
};

const resolveProjectRoot = (path: string): string => findProjectRoot(path) ?? resolve(path);

const projectAt = (candidate: string, source: ProjectSource): ResolvedProject => ({
    root: resolveProjectRoot(candidate),
    source,
});

const resolveProject = (
    workingDirectory: string,
    getAppRoot: () => string | undefined,
    projectRoot: string | undefined,
): ResolvedProject => {
    if (projectRoot !== undefined) {
        return projectAt(projectRoot, "argument");
    }

    const discovered = findProjectRoot(workingDirectory);

    if (discovered !== undefined) {
        return { root: discovered, source: "workingDirectory" };
    }

    const appRoot = getAppRoot();

    return appRoot === undefined
        ? { root: resolve(workingDirectory), source: "workingDirectory" }
        : projectAt(appRoot, "app");
};

const startReferenceWorker = (): ReferenceWorker => {
    const thread = new Worker(new URL("./reference-worker.js", import.meta.url));
    const rpc = createBirpc<ReferenceFunctions>(
        {},
        {
            post: (data) => thread.postMessage(data),
            on: (listener) => thread.on("message", listener),
            timeout: -1,
        },
    );

    thread.on("error", (error) => rpc.$close(normalizeError(error)));
    thread.on("exit", () => rpc.$close(new Error("The API reference worker stopped")));

    return { rpc, thread };
};

const createReferenceProvider = (options: ReferenceProviderOptions): ReferenceProvider => {
    const getWorkingDirectory = options.getWorkingDirectory ?? (() => process.cwd());
    let worker: ReferenceWorker | undefined;

    const runningWorker = (): BirpcReturn<ReferenceFunctions> => {
        if (worker === undefined || worker.rpc.$closed) {
            worker = startReferenceWorker();
        }

        return worker.rpc;
    };

    const projectReference = (root: string): ProjectReference => ({
        lookup: (...args) => runningWorker().lookup(root, ...args),
        namespaceOverview: (...args) => runningWorker().namespaceOverview(root, ...args),
        namespaces: () => runningWorker().namespaces(root),
        overview: () => runningWorker().overview(root),
        search: (...args) => runningWorker().search(root, ...args),
        symbolNames: (...args) => runningWorker().symbolNames(root, ...args),
    });

    return {
        get: (projectRoot) => {
            const project = resolveProject(getWorkingDirectory(), options.getAppRoot, projectRoot);

            return { ...project, reference: projectReference(project.root) };
        },
        close: async () => {
            await worker?.thread.terminate();
        },
    };
};

const projectNote = (project: ResolvedProject): string =>
    `Project: ${project.root} (${PROJECT_SOURCE_LABELS[project.source]})`;

const withProjectNote = (result: CallToolResult, note: string): CallToolResult => ({
    ...result,
    content: [...result.content, { type: "text", text: note }],
});

const scopedResult = async (
    provider: ReferenceProvider,
    projectRoot: string | undefined,
    render: (reference: ProjectReference) => Promise<CallToolResult>,
): Promise<CallToolResult> => {
    const scoped = provider.get(projectRoot);

    try {
        return withProjectNote(await render(scoped.reference), projectNote(scoped));
    } catch (error) {
        return withProjectNote(textError(errorMessage(error)), projectNote(scoped));
    }
};

const formatCandidates = (candidates: ApiSymbol[]): string =>
    candidates.map((candidate) => `- ${candidate.namespace}.${candidate.name} (${candidate.kind})`).join("\n");

const buildSearchOptions = (args: ToolArgs<typeof searchApiShape>): SearchOptions => ({
    query: args.query,
    ...(args.namespace !== undefined && { namespace: args.namespace }),
    ...(args.kind !== undefined && { kinds: [args.kind] }),
    ...(args.limit !== undefined && { limit: args.limit }),
});

const namespaceNames = async (reference: ProjectReference): Promise<string[]> => {
    const namespaces = await reference.namespaces();

    return namespaces.map((summary) => summary.name);
};

const listApiResult = async (reference: ProjectReference, namespace: string | undefined): Promise<CallToolResult> => {
    if (namespace === undefined) {
        return textContent(await reference.overview());
    }

    const overview = await reference.namespaceOverview(namespace);

    if (overview === undefined) {
        const names = await namespaceNames(reference);

        return textError(`Unknown namespace "${namespace}". Available namespaces: ${names.join(", ")}`);
    }

    return textContent(overview);
};

const searchApiResult = async (
    reference: ProjectReference,
    args: ToolArgs<typeof searchApiShape>,
): Promise<CallToolResult> => {
    const results = await reference.search(buildSearchOptions(args));

    if (results.length === 0) {
        return textContent(
            `No symbols or members matched "${args.query}". Try a shorter substring or \`gtkx_list_api\`.`,
        );
    }

    return textContent(JSON.stringify(results, null, 2));
};

const apiDocsResult = async (
    reference: ProjectReference,
    args: ToolArgs<typeof apiDocsShape>,
): Promise<CallToolResult> => {
    const result = await reference.lookup(args.symbol, args.kind);

    if (result.outcome === "notFound") {
        return textError(`No symbol named "${args.symbol}". Use \`gtkx_search_api\` to find the right name.`);
    }

    if (result.outcome === "ambiguous") {
        return textError(
            `"${args.symbol}" matches several symbols. Pass a qualified name or a kind:\n` +
                formatCandidates(result.candidates),
        );
    }

    return textContent(result.markdown);
};

const listApiTool = (provider: ReferenceProvider): Tool =>
    defineTool({
        name: "gtkx_list_api",
        title: "List API reference",
        kind: "readOnly",
        description:
            "List the project's generated bindings API (`@gtkx/gi` and `@gtkx/jsx`), including Adwaita, " +
            "GTK4, and its declared GIR libraries. Without a namespace, returns every namespace with symbol counts; " +
            "with a namespace, lists all of its symbols grouped by kind.",
        inputSchema: listApiShape,
        handler: ({ namespace, projectRoot }) =>
            scopedResult(provider, projectRoot, (reference) => listApiResult(reference, namespace)),
    });

const searchApiTool = (provider: ReferenceProvider): Tool =>
    defineTool({
        name: "gtkx_search_api",
        title: "Search API reference",
        kind: "readOnly",
        description:
            "Search the project's generated bindings API by name: classes, interfaces, records, enums, functions " +
            "and other symbols, the constructors, static methods, properties, signals, methods, fields and " +
            "virtual methods of classes, interfaces and records, and the values of enums. Returns the best matches " +
            "first, with namespace, kind and a one-line summary; a member's name is `Owner.member`. Read one with " +
            "`gtkx_get_api_docs`.",
        inputSchema: searchApiShape,
        handler: (args) => scopedResult(provider, args.projectRoot, (reference) => searchApiResult(reference, args)),
    });

const getApiDocsTool = (provider: ReferenceProvider): Tool =>
    defineTool({
        name: "gtkx_get_api_docs",
        title: "Get API docs",
        kind: "readOnly",
        description:
            "Get the reference page for one symbol of the project's generated bindings: JSX elements " +
            "(props, signals, methods) or `@gtkx/gi` classes, interfaces, records, enums, callbacks, aliases, " +
            "functions, and constants. A class page can run to hundreds of kilobytes; pass a member name such " +
            "as `Gio.File.replaceContentsAsync` to get only that member's section.",
        inputSchema: apiDocsShape,
        handler: (args) => scopedResult(provider, args.projectRoot, (reference) => apiDocsResult(reference, args)),
    });

const buildReferenceTools = (provider: ReferenceProvider): Tool[] => [
    listApiTool(provider),
    searchApiTool(provider),
    getApiDocsTool(provider),
];

const markdownResource = (uri: URL, text: string): ReadResourceResult => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text }],
});

const variableValue = (value: string | string[] | undefined): string =>
    Array.isArray(value) ? (value[0] ?? "") : (value ?? "");

const withLoadFallback = async <T>(load: () => Promise<T>, fallback: T): Promise<T> => {
    try {
        return await load();
    } catch {
        return fallback;
    }
};

const completeNames = (
    provider: ReferenceProvider,
    value: string,
    collect: (reference: ProjectReference) => Promise<string[]>,
): Promise<string[]> =>
    withLoadFallback(async () => {
        const names = await collect(provider.get().reference);

        return names.filter((name) => name.toLowerCase().startsWith(value.toLowerCase()));
    }, []);

const namespaceCompleter =
    (provider: ReferenceProvider) =>
    (value: string): Promise<string[]> =>
        completeNames(provider, value, namespaceNames);

const completeSymbol = (provider: ReferenceProvider, namespace: string, value: string): Promise<string[]> => {
    if (namespace.length === 0) {
        return Promise.resolve([]);
    }

    return completeNames(provider, value, (reference) => reference.symbolNames(namespace));
};

const resourceNotFound = (message: string): McpError => new McpError(ErrorCode.InvalidParams, message);

const symbolPage = async (
    uri: URL,
    provider: ReferenceProvider,
    namespace: string,
    symbol: string,
): Promise<ReadResourceResult> => {
    const result = await provider.get().reference.lookup(`${namespace}.${symbol}`);

    if (result.outcome === "page") {
        return markdownResource(uri, result.markdown);
    }

    if (result.outcome === "ambiguous") {
        throw resourceNotFound(
            `"${namespace}.${symbol}" matches several symbols:\n${formatCandidates(result.candidates)}`,
        );
    }

    throw resourceNotFound(`No symbol named "${namespace}.${symbol}"`);
};

const registerIndexResource = (server: ResourceServer, provider: ReferenceProvider): void => {
    server.registerResource(
        "gtkx-api-reference",
        "gtkx://reference/index",
        {
            title: "GTKX API reference index",
            description: "Namespaces of the project's generated bindings, with symbol and JSX element counts.",
            mimeType: "text/markdown",
        },
        async (uri) => markdownResource(uri, await provider.get().reference.overview()),
    );
};

const registerNamespaceResource = (server: ResourceServer, provider: ReferenceProvider): void => {
    server.registerResource(
        "gtkx-api-namespace",
        new ResourceTemplate("gtkx://reference/{namespace}", {
            list: () =>
                withLoadFallback(
                    async () => {
                        const names = await namespaceNames(provider.get().reference);

                        return {
                            resources: names.map((name) => ({
                                uri: `gtkx://reference/${name}`,
                                name: `${name} namespace reference`,
                                mimeType: "text/markdown",
                            })),
                        };
                    },
                    { resources: [] },
                ),
            complete: {
                namespace: namespaceCompleter(provider),
            },
        }),
        {
            title: "GTKX namespace reference",
            description: "All symbols of one namespace of the project's generated bindings, grouped by kind.",
            mimeType: "text/markdown",
        },
        async (uri, variables) => {
            const namespace = variableValue(variables.namespace);
            const overview = await provider.get().reference.namespaceOverview(namespace);

            if (overview === undefined) {
                throw resourceNotFound(`Unknown namespace "${namespace}"`);
            }

            return markdownResource(uri, overview);
        },
    );
};

const registerSymbolResource = (server: ResourceServer, provider: ReferenceProvider): void => {
    server.registerResource(
        "gtkx-api-symbol",
        new ResourceTemplate("gtkx://reference/{namespace}/{symbol}", {
            list: undefined,
            complete: {
                namespace: namespaceCompleter(provider),
                symbol: (value, context) =>
                    completeSymbol(provider, variableValue(context?.arguments?.namespace), value),
            },
        }),
        {
            title: "GTKX symbol reference",
            description:
                "Reference page for one symbol of the project's generated bindings: a JSX element or a " +
                "class, interface, record, enum, callback, alias, function, or constant.",
            mimeType: "text/markdown",
        },
        (uri, variables) =>
            symbolPage(uri, provider, variableValue(variables.namespace), variableValue(variables.symbol)),
    );
};

const registerReferenceResources = (server: ResourceServer, provider: ReferenceProvider): void => {
    registerIndexResource(server, provider);
    registerNamespaceResource(server, provider);
    registerSymbolResource(server, provider);
};

export {
    createReferenceProvider,
    buildReferenceTools,
    findProjectRoot,
    resolveProjectRoot,
    registerReferenceResources,
    type ReferenceProvider,
};
