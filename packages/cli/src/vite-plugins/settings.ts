import type { ConfigLoader } from "@gtkx/config";
import type { Environment, ModuleNode, Plugin, ResolvedConfig, Rolldown, Rollup, ViteDevServer } from "vite";
import { error, errorMessage, info, sortStringsBy } from "@gtkx/utils";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { BuildManifestCollector } from "../internal/build-manifest.js";
import type { AssetEmitter } from "./asset-emitter.js";
import { outputRootUrlExpression, prependBanner } from "../internal/banner.js";
import { DEFAULT_ENTRY_BASE } from "../internal/entry-arg.js";
import { SOURCE_ID_RE } from "../internal/source-imports.js";
import type { RetainedStagingDir } from "../internal/staging-dir.js";
import { COMPILED_SCHEMAS_FILENAME } from "../settings/compile.js";
import { INSTALLED_SCHEMA_PREFIX, readInstalledSchema } from "../settings/installed.js";
import type { ParsedSchemaFile } from "../settings/parser.js";
import { renderRuntimeModule, renderSchemaSourceModule } from "../settings/render.js";
import {
    compileSchemaFiles,
    createSchemaEnv,
    entrySchemaFiles,
    type ImportedSchemas,
    importedSchemas,
    prependSchemaDir,
    projectRelativeSchemaPath,
    readProjectSchema,
    requireStagedSchema,
    SCHEMA_SUFFIX,
    type SchemaEnv,
    schemaError,
    sourceSchemas,
    stagedSchemaFiles,
    uniqueSchemaFiles,
    withCompiledSchemas,
} from "../settings/schema.js";
import { stripQuery } from "./strip-query.js";
import { createVirtualNamespace } from "./virtual-module.js";

type SettingsPluginOptions = {
    buildManifest: BuildManifestCollector | undefined;
    entryPath: string | undefined;
    schemaDir: RetainedStagingDir;
};

type PluginState = {
    schemaDir: RetainedStagingDir;
    rootDir: string;
    entryPath: string | undefined;
    entrySchemas: Promise<string[]> | null;
    settingsSchemas: readonly string[];
    isSchemaSourceOnly: boolean;
    isBuild: boolean;
    schemaEnv: SchemaEnv | null;
    schemaEnvTimer: ReturnType<typeof setTimeout> | null;
    schemaImporters: Map<string, string | undefined>;
    loadedSchemas: Set<string>;
    compiledReferenceId: string | null;
};

type SchemaLoadContext = Pick<Rolldown.PluginContext, "emitFile"> & { environment: Environment };
type SchemaResolveContext = Parameters<typeof resolveToVirtual>[0];
type SchemaResolveRequest = Parameters<typeof resolveToVirtual>[1];

const VIRTUAL_PREFIX = "\0gtkx-settings:";
const VIRTUAL_SOURCE = "\0gtkx-settings-source";
const VIRTUAL_INSTALLED_PREFIX = "\0gtkx-settings-installed:";
const SOURCE_MODULE_RE = /\.(?:[jt]sx?|m[jt]s)$/;
const SCHEMA_ID_RE = /\.gschema\.xml$/;
const SCHEMA_ENV_DEBOUNCE_MS = 50;
const VIRTUAL_ID_RE = new RegExp(`^${VIRTUAL_PREFIX}`);
const VIRTUAL_SOURCE_RE = new RegExp(`^${VIRTUAL_SOURCE}$`);
const VIRTUAL_INSTALLED_RE = new RegExp(`^${VIRTUAL_INSTALLED_PREFIX}`);
const INSTALLED_SCHEMA_RE = new RegExp(`^${INSTALLED_SCHEMA_PREFIX}`);
const { isVirtual, toVirtualId, fromVirtualId, resolveToVirtual } = createVirtualNamespace(VIRTUAL_PREFIX);

const schemaEnvBanner = (chunk: Rollup.RenderedChunk): string =>
    [
        "globalThis.process.env.GSETTINGS_SCHEMA_DIR = [",
        `    ${outputRootUrlExpression(chunk)},`,
        "    globalThis.process.env.GSETTINGS_SCHEMA_DIR,",
        "]",
        "    .filter(Boolean)",
        '    .join(":");',
    ].join("\n");

const ensureSchemaEnv = (state: PluginState): SchemaEnv =>
    (state.schemaEnv ??= createSchemaEnv(state.rootDir, state.settingsSchemas));

const didUpdateImports = (state: PluginState, path: string): boolean => {
    const didChange = ensureSchemaEnv(state).scan.update(path);

    if (didChange) {
        state.entrySchemas = null;
    }

    return didChange;
};

const syncSchemaEnv = (state: PluginState): void => {
    try {
        ensureSchemaEnv(state).emit();
    } catch (error_) {
        error(`Failed to generate GSettings schema types: ${errorMessage(error_)}`);
    }
};

const cancelSchemaEnvSync = (state: PluginState): void => {
    if (state.schemaEnvTimer === null) {
        return;
    }

    clearTimeout(state.schemaEnvTimer);
    state.schemaEnvTimer = null;
};

const scheduleSchemaEnvSync = (state: PluginState): void => {
    cancelSchemaEnvSync(state);

    state.schemaEnvTimer = setTimeout(() => {
        state.schemaEnvTimer = null;
        syncSchemaEnv(state);
    }, SCHEMA_ENV_DEBOUNCE_MS);
};

const applyResolvedConfig = async (
    state: PluginState,
    config: ResolvedConfig,
    loadConfig: ConfigLoader,
): Promise<void> => {
    state.isBuild = config.command === "build";
    state.rootDir = config.root;
    state.settingsSchemas = (await loadConfig.load(config.root)).config.settingsSchemas ?? [];
    state.isSchemaSourceOnly = (await loadConfig.resolve(config.root)).future.v3UntouchedEnvironment;
    syncSchemaEnv(state);
};

/** Finds a module that imports the schema at `filePath`. Vite resolves no import of a module it takes from a cache. */
const schemaImporter = (state: PluginState, filePath: string): string | undefined =>
    state.schemaImporters.get(filePath) ?? importedSchemas(ensureSchemaEnv(state).scan.getImports()).get(filePath);

/** Lists the schemas that the application's entry reaches, following its imports again only after one changed. */
const getEntrySchemas = (state: PluginState, environment: Environment): Promise<string[]> =>
    (state.entrySchemas ??= entrySchemaFiles(
        environment,
        state.entryPath ?? join(state.rootDir, DEFAULT_ENTRY_BASE),
        ensureSchemaEnv(state).scan.getImports(),
    ));

const compileProjectSchemas = (state: PluginState, schemaFiles: string[], loaded: ImportedSchemas): void => {
    const dir = state.schemaDir.retain();
    compileSchemaFiles(dir, schemaFiles, loaded);
    process.env.GSETTINGS_SCHEMA_DIR = prependSchemaDir(dir, process.env.GSETTINGS_SCHEMA_DIR);
};

/**
 * Compiles the schemas that the application's entry reaches before the others, so that GLib finds them even when it
 * reads the compiled schemas before a module loads one.
 */
const compileEntrySchemas = async (state: PluginState, environment: Environment): Promise<void> => {
    const entrySchemas = await getEntrySchemas(state, environment);

    if (entrySchemas.length > 0) {
        const imports = ensureSchemaEnv(state).scan.getImports();
        compileProjectSchemas(state, stagedSchemaFiles(state.rootDir, imports, entrySchemas), new Map());
    }
};

/**
 * Compiles the schema that a module loads with those loaded before it. It replaces an unused schema that declares its
 * ID, except when only modules outside the source directories import it, such as tests, and the sources the other one.
 */
const compileLoadedSchema = (state: PluginState, entrySchemas: string[], filePath: string): void => {
    const imports = ensureSchemaEnv(state).scan.getImports();
    const isSameName = (path: string): boolean => basename(path) === basename(filePath);
    const loaded = [...state.loadedSchemas];
    const isPreferred = loaded.some(isSameName) || sourceSchemas(state.rootDir, imports).has(filePath);
    const schemaFiles = [
        ...loaded.filter((path) => !isSameName(path)),
        ...(isPreferred ? [filePath] : []),
        ...stagedSchemaFiles(state.rootDir, imports, entrySchemas).map((path) => (isSameName(path) ? filePath : path)),
        filePath,
    ];
    compileProjectSchemas(state, schemaFiles, new Map([[filePath, schemaImporter(state, filePath)]]));
};

const registerSchemaForMode = (state: PluginState, entrySchemas: string[], filePath: string): void => {
    const fileName = basename(filePath);

    if (state.isBuild) {
        state.loadedSchemas.add(filePath);
        info(`Queued GSettings schema: ${fileName}`);

        return;
    }

    requireStagedSchema(state.rootDir, ensureSchemaEnv(state).scan.getImports(), entrySchemas, filePath);
    compileLoadedSchema(state, entrySchemas, filePath);
    state.loadedSchemas.add(filePath);
    info(`Compiled GSettings schema: ${fileName}`);
};

const readLoadedSchema = (state: PluginState, entrySchemas: string[], filePath: string): ParsedSchemaFile => {
    try {
        return readProjectSchema(state.rootDir, ensureSchemaEnv(state).scan.getImports(), entrySchemas, filePath);
    } catch (error_) {
        throw schemaError(filePath, schemaImporter(state, filePath), error_);
    }
};

const loadSchemaSourceModule = (ctx: Pick<Rolldown.PluginContext, "emitFile">, state: PluginState): string => {
    state.compiledReferenceId ??= ctx.emitFile({ type: "asset", fileName: COMPILED_SCHEMAS_FILENAME, source: "" });

    return renderSchemaSourceModule(state.compiledReferenceId);
};

const loadSchemaModule = async (
    ctx: SchemaLoadContext,
    state: PluginState,
    id: string,
): Promise<string | undefined> => {
    if (id === VIRTUAL_SOURCE) {
        return loadSchemaSourceModule(ctx, state);
    }

    if (id.startsWith(VIRTUAL_INSTALLED_PREFIX)) {
        return renderRuntimeModule(readInstalledSchema(id.slice(VIRTUAL_INSTALLED_PREFIX.length)));
    }

    if (!isVirtual(id)) {
        return undefined;
    }

    const filePath = fromVirtualId(id);
    const entrySchemas = await getEntrySchemas(state, ctx.environment);
    registerSchemaForMode(state, entrySchemas, filePath);

    return renderRuntimeModule(
        readLoadedSchema(state, entrySchemas, filePath),
        state.isBuild ? VIRTUAL_SOURCE : undefined,
    );
};

const rejectLegacySchemaSpecifier = (source: string): void => {
    if (source.startsWith("#data/")) {
        throw new Error(`${JSON.stringify(source)} uses the legacy #data schema form`);
    }
};

const resolveSchemaId = async (
    ctx: SchemaResolveContext,
    state: PluginState,
    request: SchemaResolveRequest,
): Promise<string | undefined> => {
    if (request.source === VIRTUAL_SOURCE) {
        return VIRTUAL_SOURCE;
    }

    if (request.source.startsWith(INSTALLED_SCHEMA_PREFIX)) {
        return `${VIRTUAL_INSTALLED_PREFIX}${request.source.slice(INSTALLED_SCHEMA_PREFIX.length)}`;
    }

    if (!request.source.endsWith(SCHEMA_SUFFIX)) {
        return;
    }

    rejectLegacySchemaSpecifier(request.source);

    const id = await resolveToVirtual(ctx, request);

    if (id !== undefined) {
        state.schemaImporters.set(fromVirtualId(id), request.importer && stripQuery(request.importer));
    }

    return id;
};

const buildSchemaPaths = (rootDir: string, schemaFiles: string[]): string[] =>
    schemaFiles.map((filePath) => {
        const rel = projectRelativeSchemaPath(rootDir, filePath);

        if (rel === null) {
            throw new Error(`Cannot package the GSettings schema ${filePath}: it is outside ${rootDir}`);
        }

        return rel;
    });

const emitBuildSchemas = (
    ctx: AssetEmitter,
    state: PluginState,
    buildManifest: BuildManifestCollector | undefined,
): void => {
    if (!state.isBuild) {
        return;
    }

    const rootDir = state.rootDir;
    const schemaFiles = uniqueSchemaFiles([...state.loadedSchemas]);
    const schemas = buildSchemaPaths(rootDir, schemaFiles);

    if (buildManifest !== undefined) {
        buildManifest.schemas = schemas;
    }

    for (const filePath of schemaFiles) {
        ctx.emitFile({ type: "asset", fileName: basename(filePath), source: readFileSync(filePath) });
    }
};

const fillCompiledSchemas = (
    ctx: Pick<Rolldown.PluginContext, "getFileName">,
    bundle: Rolldown.OutputBundle,
    state: PluginState,
): void => {
    if (state.compiledReferenceId === null) {
        return;
    }

    const output = bundle[ctx.getFileName(state.compiledReferenceId)];

    if (output?.type !== "asset") {
        throw new Error(`Cannot find the emitted ${COMPILED_SCHEMAS_FILENAME} asset`);
    }

    const schemaFiles = uniqueSchemaFiles([...state.loadedSchemas]);
    output.source = withCompiledSchemas(
        sortStringsBy(state.loadedSchemas, (path) => basename(path)),
        state.schemaImporters,
        (dir) => readFileSync(join(dir, COMPILED_SCHEMAS_FILENAME)),
    );
    info(`Compiled ${String(schemaFiles.length)} GSettings schema(s)`);
};

const handleSchemaHotUpdate = async (
    state: PluginState,
    file: string,
    server: ViteDevServer,
): Promise<ModuleNode[] | undefined> => {
    if (!state.loadedSchemas.has(file)) {
        return;
    }

    compileLoadedSchema(state, await getEntrySchemas(state, server.environments.ssr), file);
    info(`Recompiled GSettings schema: ${basename(file)}`);
    const mod = server.moduleGraph.getModuleById(toVirtualId(file));

    if (mod) {
        server.moduleGraph.invalidateModule(mod);

        return [mod];
    }

    return undefined;
};

const watchSchemaFiles = (state: PluginState, server: ViteDevServer): void => {
    const onClose = (): void => {
        cancelSchemaEnvSync(state);
        state.schemaDir.release();
    };

    server.httpServer?.once("close", onClose);
    server.watcher.once("close", onClose);

    const refreshSchemaTypes = (file: string): void => {
        if (file.endsWith(SCHEMA_SUFFIX) || SOURCE_MODULE_RE.test(file)) {
            didUpdateImports(state, file);
            scheduleSchemaEnvSync(state);
        }
    };

    server.watcher.on("add", refreshSchemaTypes);
    server.watcher.on("change", refreshSchemaTypes);
    server.watcher.on("unlink", refreshSchemaTypes);
};

function gtkxSettings(
    loadConfig: ConfigLoader,
    { buildManifest, entryPath, schemaDir }: SettingsPluginOptions,
): Plugin {
    const state: PluginState = {
        schemaDir,
        rootDir: process.cwd(),
        entryPath,
        entrySchemas: null,
        settingsSchemas: [],
        isSchemaSourceOnly: false,
        isBuild: false,
        schemaEnv: null,
        schemaEnvTimer: null,
        schemaImporters: new Map(),
        loadedSchemas: new Set(),
        compiledReferenceId: null,
    };

    return {
        name: "gtkx:settings",
        enforce: "pre",

        configResolved(config) {
            return applyResolvedConfig(state, config, loadConfig);
        },

        async configureServer(server) {
            watchSchemaFiles(state, server);
            await compileEntrySchemas(state, server.environments.ssr);
        },

        outputOptions(options) {
            if (!state.isBuild || state.isSchemaSourceOnly) {
                return;
            }

            return prependBanner(options, schemaEnvBanner);
        },

        resolveId: {
            filter: { id: { include: [SCHEMA_ID_RE, VIRTUAL_SOURCE_RE, INSTALLED_SCHEMA_RE] } },

            handler(source, importer, options) {
                return resolveSchemaId(this, state, { source, importer, options });
            },
        },

        load: {
            filter: { id: { include: [VIRTUAL_ID_RE, VIRTUAL_SOURCE_RE, VIRTUAL_INSTALLED_RE] } },

            handler(id) {
                return loadSchemaModule(this, state, id);
            },
        },

        transform: {
            filter: { id: SOURCE_ID_RE },

            handler(_code, id) {
                if (!state.isBuild && didUpdateImports(state, stripQuery(id))) {
                    scheduleSchemaEnvSync(state);
                }
            },
        },

        buildEnd() {
            emitBuildSchemas(this, state, buildManifest);
        },

        generateBundle(_options, bundle) {
            fillCompiledSchemas(this, bundle, state);
        },

        closeBundle() {
            cancelSchemaEnvSync(state);
            state.schemaDir.release();
        },

        handleHotUpdate({ file, server }) {
            return handleSchemaHotUpdate(state, file, server);
        },
    };
}

export { gtkxSettings };
