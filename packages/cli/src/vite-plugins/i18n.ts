import type { ConfigLoader } from "@gtkx/config";
import type { Plugin, ResolvedConfig, Rollup } from "vite";
import { createConfigLoader, GTKX_ELEMENTS_VIRTUAL_ID } from "@gtkx/config/internal";
import { logger, toPosixPath } from "@gtkx/utils";
import { MagicString } from "magic-string";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, posix, relative, resolve } from "node:path";
import {
    type CatalogProject,
    compileCatalogs,
    LOCALE_DIRNAME,
    resolveCatalogProject,
    synchronizeCatalogs,
    type WrittenCatalog,
} from "../i18n/catalogs.js";
import { I18N_RUNTIME_CONFIG_FILENAME, renderI18nRuntimeConfig } from "../i18n/runtime-config.js";
import {
    didUpdateSourceMessages,
    extractSourceCatalog,
    scanSourceMessages,
    SourceExtractionError,
    type SourceMessageScan,
} from "../i18n/source-messages.js";
import { editedCode, importStatement, prependStatement } from "../internal/entry-imports.js";
import { packageForModule } from "./build-manifest.js";
import { ESM_EXTENSION } from "./esm-extension.js";
import { stripQuery } from "./strip-query.js";

type CatalogWriteListener = (catalogs: WrittenCatalog[]) => void;

type I18nPluginOptions = {
    entryPath: string;
    loadConfig?: ConfigLoader | undefined;
    onCatalogsWritten?: CatalogWriteListener | undefined;
    shouldPreserveMetadataMessages?: boolean | undefined;
    shouldRecoverExtractionErrors?: boolean | undefined;
};

type I18nState = {
    entryPath: string;
    entryBootstrap: string;
    elementsImport: string;
    bootstrapFileName: string;
    isBuild: boolean;
    entryLoadsRuntime: boolean;
    i18nRoot: string;
    outDir: string;
    project: CatalogProject | null;
    extraction: Promise<void>;
    messages: SourceMessageScan | null;
    onCatalogsWritten: CatalogWriteListener;
};

const BOOTSTRAP_SPECIFIER = "@gtkx/i18n/bootstrap";
const ENTRY_BOOTSTRAP_ID = "\0gtkx-entry-bootstrap";
const ENTRY_BOOTSTRAP_STEM = "entry-bootstrap";
const RUNTIME_PACKAGE = "@gtkx/runtime";
const PROGRAM_NAME_SPECIFIER = "@gtkx/react/program-name";
const PROGRAM_NAME_PACKAGES = ["@gtkx/react", "@gtkx/gi"];
const LOCALE_URL_PLACEHOLDER = "__GTKX_BUNDLE_LOCALE_CONFIG__";
const LOCALE_MODULE_PATHS = new Set(["dist/locale.js", "src/locale.ts"]);
const LOCALE_URL_PATTERN = /new URL\((["'])gtkx-i18n\.json\1,\s*import\.meta\.url\)/;

const createI18nState = (entryPath: string, onCatalogsWritten: CatalogWriteListener): I18nState => ({
    entryPath,
    entryBootstrap: "",
    elementsImport: "",
    bootstrapFileName: "",
    isBuild: false,
    entryLoadsRuntime: false,
    extraction: Promise.resolve(),
    i18nRoot: "",
    messages: null,
    outDir: "",
    project: null,
    onCatalogsWritten,
});

const isI18nLocaleModule = (state: I18nState, id: string): boolean => {
    if (state.i18nRoot.length === 0) {
        return false;
    }

    const path = toPosixPath(relative(state.i18nRoot, stripQuery(id)));

    return LOCALE_MODULE_PATHS.has(path);
};

const markLocaleUrl = (code: string): string =>
    code.replace(LOCALE_URL_PATTERN, () => `new URL(${JSON.stringify(LOCALE_URL_PLACEHOLDER)}, import.meta.url)`);

const localeUrlForChunk = (fileName: string): string => {
    const path = posix.relative(posix.dirname(fileName), I18N_RUNTIME_CONFIG_FILENAME);

    return path.length === 0 ? "." : path;
};

const rebaseLocaleUrl = (state: I18nState, code: MagicString, chunk: Rollup.RenderedChunk): void => {
    if (chunk.moduleIds.every((id) => !isI18nLocaleModule(state, id))) {
        return;
    }

    const placeholder = JSON.stringify(LOCALE_URL_PLACEHOLDER);
    const start = code.original.indexOf(placeholder);

    if (start === -1) {
        throw new Error(`Unable to locate the @gtkx/i18n locale fallback in ${chunk.fileName}`);
    }

    code.overwrite(start, start + placeholder.length, JSON.stringify(localeUrlForChunk(chunk.fileName)));
};

const isRuntimeModule = (id: string): boolean => packageForModule(id)?.manifest.name === RUNTIME_PACKAGE;

const loadsRuntime = (context: Rollup.PluginContext, entryId: string): boolean => {
    const seen = new Set<string>();
    const pending = [entryId];

    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
        if (seen.has(id)) {
            continue;
        }

        if (isRuntimeModule(id)) {
            return true;
        }

        seen.add(id);
        const info = context.getModuleInfo(id);
        pending.push(...(info?.importedIds ?? []), ...(info?.dynamicallyImportedIds ?? []));
    }

    return false;
};

const isEntryModule = (state: I18nState, id: string): boolean => resolve(stripQuery(id)) === state.entryPath;

const entryLoadsRuntime = (context: Rollup.PluginContext, state: I18nState): boolean => {
    const entryId = [...context.getModuleIds()].find((id) => id !== ENTRY_BOOTSTRAP_ID && isEntryModule(state, id));

    return entryId !== undefined && loadsRuntime(context, entryId);
};

const importSpecifier = (fromFileName: string, toFileName: string): string => {
    const path = posix.relative(posix.dirname(fromFileName), toFileName);

    return path.startsWith(".") ? path : `./${path}`;
};

const importBootstrap = (state: I18nState, code: MagicString, chunk: Rollup.RenderedChunk): void => {
    if (
        state.entryLoadsRuntime &&
        chunk.isEntry &&
        chunk.facadeModuleId !== null &&
        isEntryModule(state, chunk.facadeModuleId)
    ) {
        prependStatement(code, `import ${JSON.stringify(importSpecifier(chunk.fileName, state.bootstrapFileName))};`);
    }
};

const bootstrapEntry = (state: I18nState, code: string, id: string): Rollup.SourceDescription | undefined => {
    const bootstrap = (state.isBuild ? "" : state.entryBootstrap) + state.elementsImport;

    return bootstrap.length === 0 || !isEntryModule(state, id)
        ? undefined
        : editedCode(prependStatement(new MagicString(code), bootstrap));
};

const renderI18nChunk = (
    state: I18nState,
    code: string,
    chunk: Rollup.RenderedChunk,
    options: Rollup.NormalizedOutputOptions,
): ReturnType<typeof editedCode> | string | null => {
    const edited = new MagicString(code);
    rebaseLocaleUrl(state, edited, chunk);
    importBootstrap(state, edited, chunk);

    if (!edited.hasChanged()) {
        return null;
    }

    return options.sourcemap === false ? edited.toString() : editedCode(edited);
};

const hasPackage = (projectRequire: NodeJS.Require, name: string): boolean => {
    try {
        projectRequire.resolve(`${name}/package.json`);

        return true;
    } catch {
        return false;
    }
};

const applyResolvedConfig = async (
    state: I18nState,
    config: ResolvedConfig,
    loadConfig: ConfigLoader,
): Promise<void> => {
    state.entryPath = resolve(config.root, state.entryPath);
    state.outDir = resolve(config.root, config.build.outDir);
    state.isBuild = config.command === "build";
    state.bootstrapFileName = posix.join(config.build.assetsDir, ENTRY_BOOTSTRAP_STEM + ESM_EXTENSION);
    const application = await loadConfig.resolve(config.root);
    state.project = resolveCatalogProject(config.root, application.translationDomain);
    const projectRequire = createRequire(resolve(config.root, "package.json"));

    if (state.project !== null) {
        state.i18nRoot = dirname(projectRequire.resolve("@gtkx/i18n/package.json"));
    }

    state.entryBootstrap = [
        ...(PROGRAM_NAME_PACKAGES.every((name) => hasPackage(projectRequire, name)) ? [PROGRAM_NAME_SPECIFIER] : []),
        ...(state.project === null ? [] : [BOOTSTRAP_SPECIFIER]),
    ]
        .map(importStatement)
        .join("");

    state.elementsImport =
        application.elements === null && Object.keys(application.elementComponents).length === 0
            ? ""
            : importStatement(GTKX_ELEMENTS_VIRTUAL_ID);
};

const emitCatalogs = (ctx: Pick<Rollup.PluginContext, "emitFile">, state: I18nState): void => {
    const project = state.project;

    if (project === null) {
        return;
    }

    mkdirSync(state.outDir, { recursive: true });
    compileCatalogs(project, resolve(state.outDir, LOCALE_DIRNAME));

    ctx.emitFile({
        type: "asset",
        fileName: I18N_RUNTIME_CONFIG_FILENAME,
        source: renderI18nRuntimeConfig(LOCALE_DIRNAME),
    });
};

const extractProjectMessages = async (state: I18nState, shouldPreserveMetadataMessages: boolean): Promise<void> => {
    const project = state.project;

    if (project === null) {
        return;
    }

    state.messages = scanSourceMessages(project);
    await extractSourceCatalog(state.messages, { shouldPreserveMetadataMessages });
    state.onCatalogsWritten(synchronizeCatalogs(project));
};

const updateProjectMessages = async (
    { messages }: I18nState,
    path: string,
    shouldPreserveMetadataMessages: boolean,
): Promise<void> => {
    if (messages === null || !didUpdateSourceMessages(messages, path)) {
        return;
    }

    await extractSourceCatalog(messages, { shouldPreserveMetadataMessages });
};

const settleExtraction = async (pending: Promise<void>): Promise<void> => {
    try {
        await pending;
    } catch {
        return;
    }
};

const queueExtraction = (state: I18nState, extract: () => Promise<void>): Promise<void> => {
    const prior = state.extraction;

    const pending = (async (): Promise<void> => {
        await settleExtraction(prior);
        await extract();
    })();

    state.extraction = pending;

    return pending;
};

const refreshProjectMessages = async (
    state: I18nState,
    path: string,
    shouldPreserveMetadataMessages: boolean,
): Promise<void> => {
    try {
        await queueExtraction(state, () => updateProjectMessages(state, path, shouldPreserveMetadataMessages));
    } catch (error) {
        logger.error(error instanceof Error ? error.message : String(error));
    }
};

const recoverInitialSourceExtraction = async (
    state: I18nState,
    shouldPreserveMetadataMessages: boolean,
): Promise<void> => {
    try {
        await queueExtraction(state, () => extractProjectMessages(state, shouldPreserveMetadataMessages));
    } catch (error) {
        if (!(error instanceof SourceExtractionError)) {
            throw error;
        }

        logger.error(error.message);
    }
};

const gtkxI18n = ({
    entryPath,
    loadConfig = createConfigLoader(),
    onCatalogsWritten = (): void => undefined,
    shouldPreserveMetadataMessages = true,
    shouldRecoverExtractionErrors = false,
}: I18nPluginOptions): Plugin => {
    const state = createI18nState(entryPath, onCatalogsWritten);

    return {
        name: "gtkx:i18n",
        enforce: "pre",

        configResolved: (config) => applyResolvedConfig(state, config, loadConfig),

        buildStart() {
            if (state.isBuild && state.entryBootstrap.length > 0) {
                this.emitFile({ type: "chunk", id: ENTRY_BOOTSTRAP_ID, fileName: state.bootstrapFileName });
            }

            return shouldRecoverExtractionErrors
                ? recoverInitialSourceExtraction(state, shouldPreserveMetadataMessages)
                : queueExtraction(state, () => extractProjectMessages(state, shouldPreserveMetadataMessages));
        },

        resolveId(source) {
            return source === ENTRY_BOOTSTRAP_ID ? ENTRY_BOOTSTRAP_ID : null;
        },

        load(id) {
            return id === ENTRY_BOOTSTRAP_ID ? state.entryBootstrap : null;
        },

        buildEnd() {
            state.entryLoadsRuntime =
                state.isBuild && state.entryBootstrap.length > 0 && entryLoadsRuntime(this, state);
        },

        hotUpdate: ({ file }) => refreshProjectMessages(state, file, shouldPreserveMetadataMessages),

        async transform(code, id) {
            if (!state.isBuild) {
                await refreshProjectMessages(state, stripQuery(id), shouldPreserveMetadataMessages);
            }

            return isI18nLocaleModule(state, id) ? markLocaleUrl(code) : bootstrapEntry(state, code, id);
        },

        renderChunk: (code, chunk, options) => renderI18nChunk(state, code, chunk, options),

        generateBundle(_options, bundle) {
            if (state.isBuild && !state.entryLoadsRuntime) {
                Reflect.deleteProperty(bundle, state.bootstrapFileName);
            }

            emitCatalogs(this, state);
        },
    };
};

export { type CatalogWriteListener, gtkxI18n };
