import type { ConfigLoader } from "@gtkx/config";
import type { Environment, ModuleNode, Plugin, ResolvedConfig, Rolldown, Rollup, ViteDevServer } from "vite";
import { resolveGlitterDirs } from "@gtkx/config/internal";
import { error, errorMessage, info, sortStringsBy, sourceStringLiteral } from "@gtkx/utils";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { RetainedStagingDir } from "../internal/staging-dir.js";
import type { ParsedSchemaFile } from "../settings/parser.js";
import type { AssetEmitter } from "./asset-emitter.js";
import { prependBanner, searchPathBanner } from "../internal/banner.js";
import { DEFAULT_ENTRY_BASE } from "../internal/entry-arg.js";
import { SOURCE_ID_RE } from "../internal/source-imports.js";
import { COMPILED_SCHEMAS_FILENAME } from "../settings/compile.js";
import { glitterSchemaDir, INSTALLED_SCHEMA_PREFIX, readInstalledSchema } from "../settings/installed.js";
import { renderRuntimeModule, renderSchemaSourceModule } from "../settings/render.js";
import {
    compileSchemaFiles,
    createSchemaEnv,
    entrySchemaFiles,
    type ImportedSchemas,
    importedSchemas,
    prependSchemaDir,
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
import { GLITTER_DIRNAME } from "./native.js";
import { stripQuery } from "./strip-query.js";
import { createVirtualNamespace } from "./virtual-module.js";

type SettingsPluginOptions = {
    entryPath: string | undefined;
    schemaDir: RetainedStagingDir;
};

type PluginState = {
    schemaDir: RetainedStagingDir;
    rootDir: string;
    entryPath: string | undefined;
    entrySchemas: Promise<string[]> | null;
    settingsSchemas: readonly string[];
    glitterDirs: string[];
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
const VIRTUAL_GLITTER_SOURCE_PREFIX = `${VIRTUAL_SOURCE}:`;
const SOURCE_MODULE_RE = /\.(?:[jt]sx?|m[jt]s)$/;
const SCHEMA_ID_RE = /\.gschema\.xml$/;
const SCHEMA_ENV_DEBOUNCE_MS = 50;
const VIRTUAL_ID_RE = new RegExp(`^${VIRTUAL_PREFIX}`);
const VIRTUAL_SOURCE_RE = new RegExp(`^${VIRTUAL_SOURCE}`);
const VIRTUAL_INSTALLED_RE = new RegExp(`^${VIRTUAL_INSTALLED_PREFIX}`);
const INSTALLED_SCHEMA_RE = new RegExp(`^${INSTALLED_SCHEMA_PREFIX}`);
const { isVirtual, toVirtualId, fromVirtualId, resolveToVirtual } = createVirtualNamespace(VIRTUAL_PREFIX);

const schemaEnvBanner = (chunk: Rollup.RenderedChunk): string => searchPathBanner(chunk, "GSETTINGS_SCHEMA_DIR", "");

const ensureSchemaEnv = (state: PluginState): SchemaEnv =>
    (state.schemaEnv ??= createSchemaEnv(state.rootDir, state.settingsSchemas, state.glitterDirs));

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
    const loaded = await loadConfig.load(config.root);
    state.settingsSchemas = loaded.config.settingsSchemas ?? [];
    state.glitterDirs = await resolveGlitterDirs(loaded.config, config.root, process.arch);
    state.isSchemaSourceOnly = (await loadConfig.resolve(config.root)).future.v3UntouchedEnvironment;
    syncSchemaEnv(state);
};

const schemaImporter = (state: PluginState, filePath: string): string | undefined =>
    state.schemaImporters.get(filePath) ?? importedSchemas(ensureSchemaEnv(state).getImports()).get(filePath);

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

const compileEntrySchemas = async (state: PluginState, environment: Environment): Promise<void> => {
    const entrySchemas = await getEntrySchemas(state, environment);

    if (entrySchemas.length > 0) {
        const imports = ensureSchemaEnv(state).getImports();
        compileProjectSchemas(state, stagedSchemaFiles(state.rootDir, imports, entrySchemas), new Map());
    }
};

const compileLoadedSchema = (state: PluginState, entrySchemas: string[], filePath: string): void => {
    const imports = ensureSchemaEnv(state).getImports();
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

    requireStagedSchema(state.rootDir, ensureSchemaEnv(state).getImports(), entrySchemas, filePath);
    compileLoadedSchema(state, entrySchemas, filePath);
    state.loadedSchemas.add(filePath);
    info(`Compiled GSettings schema: ${fileName}`);
};

const readLoadedSchema = (state: PluginState, entrySchemas: string[], filePath: string): ParsedSchemaFile => {
    try {
        return readProjectSchema(state.rootDir, ensureSchemaEnv(state).getImports(), entrySchemas, filePath);
    } catch (error_) {
        throw schemaError(filePath, schemaImporter(state, filePath), error_);
    }
};

const fileUrlExpression = (referenceId: string): string => `import.meta.ROLLUP_FILE_URL_${referenceId}`;

const loadSchemaSourceModule = (ctx: Pick<Rolldown.PluginContext, "emitFile">, state: PluginState): string => {
    state.compiledReferenceId ??= ctx.emitFile({ type: "asset", fileName: COMPILED_SCHEMAS_FILENAME, source: "" });

    return renderSchemaSourceModule(fileUrlExpression(state.compiledReferenceId));
};

const loadGlitterSourceModule = (
    ctx: Pick<Rolldown.PluginContext, "emitFile">,
    state: PluginState,
    glitterDir: string,
): string => {
    const compiled = join(glitterSchemaDir(glitterDir), COMPILED_SCHEMAS_FILENAME);

    if (!state.isBuild) {
        return renderSchemaSourceModule(sourceStringLiteral(compiled));
    }

    const referenceId = ctx.emitFile({
        type: "asset",
        fileName: join(glitterSchemaDir(GLITTER_DIRNAME), COMPILED_SCHEMAS_FILENAME),
        source: readFileSync(compiled),
    });

    return renderSchemaSourceModule(fileUrlExpression(referenceId));
};

const loadInstalledSchemaModule = (state: PluginState, id: string): string => {
    const [source] = state.glitterDirs.map((dir) => `${VIRTUAL_GLITTER_SOURCE_PREFIX}${dir}`);

    return renderRuntimeModule(readInstalledSchema(id, state.glitterDirs), source);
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
        return loadInstalledSchemaModule(state, id.slice(VIRTUAL_INSTALLED_PREFIX.length));
    }

    if (id.startsWith(VIRTUAL_GLITTER_SOURCE_PREFIX)) {
        return loadGlitterSourceModule(ctx, state, id.slice(VIRTUAL_GLITTER_SOURCE_PREFIX.length));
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
    if (VIRTUAL_SOURCE_RE.test(request.source)) {
        return request.source;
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

const emitBuildSchemas = (ctx: AssetEmitter, state: PluginState): void => {
    if (!state.isBuild) {
        return;
    }

    for (const filePath of uniqueSchemaFiles([...state.loadedSchemas])) {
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

const releaseSchemas = (state: PluginState): void => {
    cancelSchemaEnvSync(state);
    state.schemaDir.release();
};

const watchSchemaFiles = (state: PluginState, server: ViteDevServer): void => {
    const onClose = (): void => {
        releaseSchemas(state);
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

const createPluginState = ({ entryPath, schemaDir }: SettingsPluginOptions): PluginState => ({
    schemaDir,
    rootDir: process.cwd(),
    entryPath,
    entrySchemas: null,
    settingsSchemas: [],
    glitterDirs: [],
    isSchemaSourceOnly: false,
    isBuild: false,
    schemaEnv: null,
    schemaEnvTimer: null,
    schemaImporters: new Map(),
    loadedSchemas: new Set(),
    compiledReferenceId: null,
});

function gtkxSettings(loadConfig: ConfigLoader, options: SettingsPluginOptions): Plugin {
    const state = createPluginState(options);

    return {
        name: "gtkx:settings",
        enforce: "pre",

        configResolved: (config) => applyResolvedConfig(state, config, loadConfig),

        async configureServer(server) {
            watchSchemaFiles(state, server);
            await compileEntrySchemas(state, server.environments.ssr);
        },

        outputOptions(output) {
            if (!state.isBuild || state.isSchemaSourceOnly) {
                return;
            }

            return prependBanner(output, schemaEnvBanner);
        },

        resolveId: {
            filter: { id: { include: [SCHEMA_ID_RE, VIRTUAL_SOURCE_RE, INSTALLED_SCHEMA_RE] } },

            handler(source, importer, resolveOptions) {
                return resolveSchemaId(this, state, { source, importer, options: resolveOptions });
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
            emitBuildSchemas(this, state);
        },

        generateBundle(_options, bundle) {
            fillCompiledSchemas(this, bundle, state);
        },

        closeBundle() {
            releaseSchemas(state);
        },

        handleHotUpdate: ({ file, server }) => handleSchemaHotUpdate(state, file, server),
    };
}

export { gtkxSettings };
