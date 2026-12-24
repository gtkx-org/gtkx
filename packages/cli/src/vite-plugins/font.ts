import type { ConfigLoader } from "@gtkx/config";
import type { Plugin, ResolvedConfig, Rollup } from "vite";
import { readFileSync } from "node:fs";
import { parseSync } from "vite";
import type { AssetEmitter } from "./asset-emitter.js";
import { prependBanner } from "../internal/banner.js";
import { fontFileName, FONTS_DIR } from "../internal/font-path.js";
import { stagedFontStatus } from "../internal/font-staging.js";
import { createRetainedStagingDir, type RetainedStagingDir } from "../internal/staging-dir.js";
import { SOURCE_ID_RE, sourceLanguage } from "../internal/source-imports.js";
import { xdgDataDirsBanner } from "../internal/xdg-banner.js";
import { parseFontSpecifier } from "./asset-specifier.js";
import { fontFamilyNames } from "./font-name.js";
import { stripQuery } from "./strip-query.js";
import { createVirtualNamespace } from "./virtual-module.js";

type PluginState = {
    staging: RetainedStagingDir;
    isBuild: boolean;
    isFontMapOnly: boolean;
    root: string;
    emitted: Map<string, string>;
    importers: Map<string, string>;
};

type ResolveContext = Parameters<typeof resolveToVirtual>[0];
type ResolveRequest = Parameters<typeof resolveToVirtual>[1];

type RetainedFontModuleId = {
    id: string;
    moduleSideEffects: true;
};

type LoadContext = AssetEmitter & {
    addWatchFile: (file: string) => void;
    error: (message: string) => never;
};

const FONT_QUERY = "?font";
const FONT_ID_RE = /\?font$/;
const VIRTUAL_PREFIX = "\0gtkx-font:";
const VIRTUAL_ID_RE = new RegExp(`^${VIRTUAL_PREFIX}`);
const { isVirtual, fromVirtualId, resolveToVirtual } = createVirtualNamespace(VIRTUAL_PREFIX);

const unreadableFontError = (filePath: string): string =>
    `Cannot read a font family name from ${filePath}; ?font expects a TrueType, OpenType, ` +
    "TrueType Collection, WOFF, or WOFF2 font";

const unstagedFontError = (filePath: string, importer: string): string =>
    `${filePath} was not staged before the toolkit started, so ${importer} would resolve its family to a ` +
    "fallback font. Fonts are staged from ?font imports found in source files under the project root and in the " +
    "packages it depends on; move the import there, or restart to pick it up.";

const resolveFontId = async (
    ctx: ResolveContext,
    state: PluginState,
    request: ResolveRequest,
): Promise<RetainedFontModuleId | undefined> => {
    if (parseFontSpecifier(request.source) === null) {
        return undefined;
    }

    const virtualId = await resolveToVirtual(ctx, request);

    if (virtualId === undefined) {
        return undefined;
    }

    state.importers.set(virtualId, request.importer ?? state.root);

    return { id: virtualId, moduleSideEffects: true };
};

const emitFont = (ctx: LoadContext, state: PluginState, filePath: string, content: Buffer): string => {
    const fileName = `${FONTS_DIR}/${fontFileName(filePath, content)}`;
    const referenceId = state.emitted.get(fileName) ?? ctx.emitFile({ type: "asset", fileName, source: content });
    state.emitted.set(fileName, referenceId);

    return referenceId;
};

/**
 * Renders the module a `?font` import loads in a production build: it adds the emitted font `referenceId` to Pango's
 * default font map, where GTK finds it whatever `XDG_DATA_DIRS` holds, and exports the font's `family`.
 */
const renderBuildFontModule = (family: string, referenceId: string): string =>
    [
        'import { fileURLToPath } from "node:url";',
        'import { FontMap } from "@gtkx/gi/pangocairo";',
        "",
        `const location = import.meta.ROLLUP_FILE_URL_${referenceId};`,
        'FontMap.getDefault().addFontFile(location.startsWith("file:") ? fileURLToPath(location) : location);',
        `export default ${JSON.stringify(family)};`,
    ].join("\n");

const loadFontModule = (ctx: LoadContext, state: PluginState, id: string): string | undefined => {
    if (!isVirtual(id)) {
        return undefined;
    }

    const filePath = stripQuery(fromVirtualId(id));
    const content = readFileSync(filePath);
    const [family] = fontFamilyNames(content);

    if (family === undefined) {
        return ctx.error(unreadableFontError(filePath));
    }

    ctx.addWatchFile(filePath);

    if (state.isBuild) {
        return renderBuildFontModule(family, emitFont(ctx, state, filePath, content));
    }

    if (stagedFontStatus(state.staging, filePath, content) === "absent") {
        return ctx.error(unstagedFontError(filePath, state.importers.get(id) ?? state.root));
    }

    return `export default ${JSON.stringify(family)};`;
};

const hasSideEffectFontImport = (code: string, id: string): boolean => {
    const lang = sourceLanguage(stripQuery(id));

    if (lang === undefined || !code.includes(FONT_QUERY)) {
        return false;
    }

    const parsed = parseSync(id, code, { lang });

    if (parsed.errors.length > 0) {
        return false;
    }

    return parsed.module.staticImports.some(
        (statement) => statement.entries.length === 0 && parseFontSpecifier(statement.moduleRequest.value) !== null,
    );
};

const retainSideEffectFontImport = (code: string, id: string): { code: string; moduleSideEffects: true } | null =>
    hasSideEffectFontImport(code, id) ? { code, moduleSideEffects: true } : null;

const fontBanner =
    (state: PluginState) =>
    (chunk: Rollup.RenderedChunk): string =>
        state.emitted.size === 0 || state.isFontMapOnly ? "" : xdgDataDirsBanner(chunk);

const applyResolvedConfig = async (
    state: PluginState,
    config: ResolvedConfig,
    loadConfig: ConfigLoader,
): Promise<void> => {
    state.isBuild = config.command === "build";
    state.root = config.root;
    state.isFontMapOnly = (await loadConfig.resolve(config.root)).future.v3UntouchedEnvironment;
};

function gtkxFont(loadConfig: ConfigLoader, staging: RetainedStagingDir = createRetainedStagingDir("fonts")): Plugin {
    const state: PluginState = {
        staging,
        isBuild: false,
        isFontMapOnly: false,
        root: "",
        emitted: new Map(),
        importers: new Map(),
    };

    return {
        name: "gtkx:font",
        enforce: "pre",

        configResolved(config) {
            return applyResolvedConfig(state, config, loadConfig);
        },

        resolveId: {
            filter: { id: FONT_ID_RE },

            handler(source, importer, options) {
                return resolveFontId(this, state, { source, importer, options });
            },
        },

        load: {
            filter: { id: VIRTUAL_ID_RE },

            handler(id) {
                return loadFontModule(this, state, id);
            },
        },

        transform: {
            filter: { id: SOURCE_ID_RE, code: FONT_QUERY },

            handler: retainSideEffectFontImport,
        },

        outputOptions(options) {
            if (!state.isBuild) {
                return;
            }

            return prependBanner(options, fontBanner(state));
        },

        closeBundle() {
            staging.release();
        },
    };
}

export { gtkxFont };
