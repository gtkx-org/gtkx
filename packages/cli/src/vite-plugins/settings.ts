import type { ConfigLoader } from "@gtkx/config";
import type { ModuleNode, Plugin, ResolvedConfig, Rolldown, Rollup, ViteDevServer } from "vite";
import { error, errorMessage, info } from "@gtkx/utils";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { BuildManifestCollector } from "../internal/build-manifest.js";
import type { AssetEmitter } from "./asset-emitter.js";
import { outputRootUrlExpression, prependBanner } from "../internal/banner.js";
import { SOURCE_ID_RE } from "../internal/source-imports.js";
import { createRetainedStagingDir, type RetainedStagingDir, withStagingDir } from "../internal/staging-dir.js";
import { COMPILED_SCHEMAS_FILENAME, compileSchemas } from "../settings/compile.js";
import { INSTALLED_SCHEMA_PREFIX, readInstalledSchema } from "../settings/installed.js";
import { renderRuntimeModule, renderSchemaSourceModule } from "../settings/render.js";
import {
    createSchemaEnv,
    prependSchemaDir,
    projectRelativeSchemaPath,
    readProjectSchema,
    requireStagedSchema,
    SCHEMA_SUFFIX,
    type SchemaEnv,
    stageSchema,
    uniqueSchemaFiles,
} from "../settings/schema.js";
import { stripQuery } from "./strip-query.js";
import { createVirtualNamespace } from "./virtual-module.js";

type PluginState = {
    schemaDir: RetainedStagingDir;
    rootDir: string;
    settingsSchemas: readonly string[];
    isSchemaSourceOnly: boolean;
    isBuild: boolean;
    schemaEnv: SchemaEnv | null;
    schemaEnvTimer: ReturnType<typeof setTimeout> | null;
    trackedSchemas: Map<string, string>;
    buildSchemas: Set<string>;
    compiledReferenceId: string | null;
};

type SchemaResolveContext = Parameters<typeof resolveToVirtual>[0];
type SchemaResolveRequest = Parameters<typeof resolveToVirtual>[1];

const VIRTUAL_PREFIX = "\0gtkx-settings:";
const VIRTUAL_SOURCE = "\0gtkx-settings-source";
const VIRTUAL_INSTALLED_PREFIX = "\0gtkx-settings-installed:";
const SCHEMA_STAGING_PREFIX = "schemas";
const SOURCE_MODULE_RE = /\.(?:[jt]sx?|m[jt]s)$/;
const SCHEMA_ID_RE = /\.gschema\.xml$/;
const SCHEMA_ENV_DEBOUNCE_MS = 50;
const VIRTUAL_ID_RE = new RegExp(`^${VIRTUAL_PREFIX}`);
const VIRTUAL_SOURCE_RE = new RegExp(`^${VIRTUAL_SOURCE}$`);
const VIRTUAL_INSTALLED_RE = new RegExp(`^${VIRTUAL_INSTALLED_PREFIX}`);
const INSTALLED_SCHEMA_RE = new RegExp(`^${INSTALLED_SCHEMA_PREFIX}`);
const { isVirtual, fromVirtualId, resolveToVirtual } = createVirtualNamespace(VIRTUAL_PREFIX);

const schemaEnvBanner = (chunk: Rollup.RenderedChunk): string =>
    [
        "globalThis.process.env.GSETTINGS_SCHEMA_DIR = [",
        `    ${outputRootUrlExpression(chunk)},`,
        "    globalThis.process.env.GSETTINGS_SCHEMA_DIR,",
        "]",
        "    .filter(Boolean)",
        '    .join(":");',
    ].join("\n");

const ensureSchemaDir = (state: PluginState): string => {
    const existing = state.schemaDir.getPath();

    if (existing !== null) {
        return existing;
    }

    return state.schemaDir.retain();
};

const compileSchemaDir = (state: PluginState): void => {
    const dir = state.schemaDir.getPath();

    if (dir === null) {
        return;
    }

    compileSchemas(dir);
    process.env.GSETTINGS_SCHEMA_DIR = prependSchemaDir(dir, process.env.GSETTINGS_SCHEMA_DIR);
};

const ensureSchemaEnv = (state: PluginState): SchemaEnv =>
    (state.schemaEnv ??= createSchemaEnv(state.rootDir, state.settingsSchemas));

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

const registerSchemaForMode = (state: PluginState, filePath: string, id: string): void => {
    const fileName = basename(filePath);

    if (state.isBuild) {
        state.buildSchemas.add(filePath);
        info(`Queued GSettings schema: ${fileName}`);

        return;
    }

    requireStagedSchema(state.rootDir, ensureSchemaEnv(state).scan.getImports(), filePath);
    state.trackedSchemas.set(filePath, id);
    const dir = ensureSchemaDir(state);
    stageSchema(dir, filePath);
    compileSchemaDir(state);
    info(`Compiled GSettings schema: ${fileName}`);
};

const loadSchemaSourceModule = (ctx: Pick<Rolldown.PluginContext, "emitFile">, state: PluginState): string => {
    state.compiledReferenceId ??= ctx.emitFile({ type: "asset", fileName: COMPILED_SCHEMAS_FILENAME, source: "" });

    return renderSchemaSourceModule(state.compiledReferenceId);
};

const loadSchemaModule = (
    ctx: Pick<Rolldown.PluginContext, "emitFile">,
    state: PluginState,
    id: string,
): string | undefined => {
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
    registerSchemaForMode(state, filePath, id);
    const parsed = readProjectSchema(state.rootDir, ensureSchemaEnv(state).scan.getImports(), filePath);

    return renderRuntimeModule(parsed, state.isBuild ? VIRTUAL_SOURCE : undefined);
};

const compileBuildSchemas = (schemaFiles: string[]): Buffer =>
    withStagingDir("schemas-build", (dir) => {
        for (const filePath of schemaFiles) {
            stageSchema(dir, filePath);
        }

        compileSchemas(dir);

        return readFileSync(join(dir, COMPILED_SCHEMAS_FILENAME));
    });

const rejectLegacySchemaSpecifier = (source: string): void => {
    if (source.startsWith("#data/")) {
        throw new Error(`${JSON.stringify(source)} uses the legacy #data schema form`);
    }
};

const resolveSchemaId = async (
    ctx: SchemaResolveContext,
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

    return resolveToVirtual(ctx, request);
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
    const schemaFiles = uniqueSchemaFiles([...state.buildSchemas]);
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

    const schemaFiles = uniqueSchemaFiles([...state.buildSchemas]);
    output.source = compileBuildSchemas(schemaFiles);
    info(`Compiled ${String(schemaFiles.length)} GSettings schema(s)`);
};

const handleSchemaHotUpdate = (state: PluginState, file: string, server: ViteDevServer): ModuleNode[] | undefined => {
    const virtualId = state.trackedSchemas.get(file);

    if (!virtualId) {
        return;
    }

    const dir = ensureSchemaDir(state);
    stageSchema(dir, file);
    compileSchemaDir(state);
    info(`Recompiled GSettings schema: ${basename(file)}`);
    const mod = server.moduleGraph.getModuleById(virtualId);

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
            ensureSchemaEnv(state).scan.update(file);
            scheduleSchemaEnvSync(state);
        }
    };

    server.watcher.on("add", refreshSchemaTypes);
    server.watcher.on("change", refreshSchemaTypes);
    server.watcher.on("unlink", refreshSchemaTypes);
};

function gtkxSettings(
    loadConfig: ConfigLoader,
    buildManifest?: BuildManifestCollector,
    schemaDir: RetainedStagingDir = createRetainedStagingDir(SCHEMA_STAGING_PREFIX),
): Plugin {
    const state: PluginState = {
        schemaDir,
        rootDir: process.cwd(),
        settingsSchemas: [],
        isSchemaSourceOnly: false,
        isBuild: false,
        schemaEnv: null,
        schemaEnvTimer: null,
        trackedSchemas: new Map(),
        buildSchemas: new Set(),
        compiledReferenceId: null,
    };

    return {
        name: "gtkx:settings",
        enforce: "pre",

        configResolved(config) {
            return applyResolvedConfig(state, config, loadConfig);
        },

        configureServer(server) {
            watchSchemaFiles(state, server);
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
                return resolveSchemaId(this, { source, importer, options });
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
                if (!state.isBuild && ensureSchemaEnv(state).scan.update(stripQuery(id))) {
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
