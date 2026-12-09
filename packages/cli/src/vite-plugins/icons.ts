import type { ConfigLoader } from "@gtkx/config";
import type { Plugin, Rolldown, UserConfig } from "vite";
import { viteProjectRoot } from "@gtkx/config/internal";
import { info } from "@gtkx/utils";
import { MagicString } from "magic-string";
import { readFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import type { AssetEmitter } from "./asset-emitter.js";
import { prependBanner } from "../internal/banner.js";
import { type EditedCode, editedCode, importStatement, prependStatement } from "../internal/entry-imports.js";
import { relativeIconPath, resolveApplicationIcon, type ResolvedApplicationIcon } from "../internal/icon-path.js";
import { type ListedFile, listFilesRecursive } from "../internal/list-files.js";
import { xdgDataDirsBanner } from "../internal/xdg-banner.js";
import { stripQuery } from "./strip-query.js";

type PluginState = {
    applicationId: string;
    source: ResolvedApplicationIcon;
    entryPath: string | null;
    isSearchPathOnly: boolean;
    appIconsModule: string | null;
};

const ICONS_DIR = "icons";
const APP_ICONS_ID = "\0gtkx-app-icons";
const APP_ICONS_ID_RE = new RegExp(`^${APP_ICONS_ID}$`);
const REGISTER_ICONS_SPECIFIER = "@gtkx/react/register-icons";

const findIconFiles = (state: PluginState): ListedFile[] => {
    if (state.source.kind === "theme") {
        return listFilesRecursive(state.source.path);
    }

    if (state.source.kind === "none") {
        return [];
    }

    return [
        {
            absPath: state.source.path,
            rel: relativeIconPath(state.applicationId, state.source.path),
        },
    ];
};

const applyUserConfig = async (
    state: PluginState,
    config: UserConfig,
    loadConfig: ConfigLoader,
    entryPath: string | undefined,
): Promise<void> => {
    const { config: gtkxConfig, root } = await loadConfig.load(viteProjectRoot(config));
    state.applicationId = gtkxConfig.applicationId;
    state.source = resolveApplicationIcon(root, gtkxConfig.applicationId, gtkxConfig.applicationIcon);
    state.entryPath = entryPath === undefined ? null : resolve(root, entryPath);
    state.isSearchPathOnly = (await loadConfig.resolve(root)).future.v3UntouchedEnvironment;
};

/**
 * Renders the module that registers the directory of the emitted icon `referenceId`, found at `rel` in it, with
 * `@gtkx/react`, whose application element adds it to the icon theme's search path. It registers nothing where a
 * package installed the icons system-wide instead of beside the bundle.
 */
const renderAppIconsModule = (referenceId: string, rel: string): string =>
    [
        'import { existsSync } from "node:fs";',
        'import { dirname, resolve } from "node:path";',
        'import { fileURLToPath } from "node:url";',
        `import { registerAppIcons } from ${JSON.stringify(REGISTER_ICONS_SPECIFIER)};`,
        "",
        `const location = import.meta.ROLLUP_FILE_URL_${referenceId};`,
        'const icon = location.startsWith("file:") ? fileURLToPath(location) : location;',
        `const directory = resolve(dirname(icon), ${JSON.stringify(posix.relative(posix.dirname(rel), "."))});`,
        "if (existsSync(directory)) {",
        "    registerAppIcons(directory);",
        "}",
    ].join("\n");

const emitIcons = (ctx: AssetEmitter, state: PluginState): void => {
    const icons = findIconFiles(state);

    for (const { absPath, rel } of icons) {
        const referenceId = ctx.emitFile({
            type: "asset",
            fileName: join(ICONS_DIR, rel),
            source: readFileSync(absPath),
        });
        state.appIconsModule ??= renderAppIconsModule(referenceId, rel);
    }

    if (icons.length > 0) {
        info(`Copied ${String(icons.length)} icon(s) into ${ICONS_DIR}/`);
    }
};

const importAppIcons = async (
    ctx: Pick<Rolldown.PluginContext, "resolve">,
    state: PluginState,
    code: string,
    id: string,
): Promise<EditedCode | undefined> => {
    if (
        state.appIconsModule === null ||
        state.entryPath !== resolve(stripQuery(id)) ||
        (await ctx.resolve(REGISTER_ICONS_SPECIFIER, id)) === null
    ) {
        return undefined;
    }

    return editedCode(prependStatement(new MagicString(code), importStatement(APP_ICONS_ID)));
};

function gtkxIcons(loadConfig: ConfigLoader, entryPath: string | undefined): Plugin {
    const state: PluginState = {
        applicationId: "",
        source: { kind: "none" },
        entryPath: null,
        isSearchPathOnly: false,
        appIconsModule: null,
    };

    return {
        name: "gtkx:icons",
        enforce: "pre",
        apply: "build",

        async config(config: UserConfig) {
            await applyUserConfig(state, config, loadConfig, entryPath);
        },

        buildStart() {
            emitIcons(this, state);
        },

        transform(code, id) {
            return importAppIcons(this, state, code, id);
        },

        resolveId: {
            filter: { id: APP_ICONS_ID_RE },

            handler(id) {
                return id;
            },
        },

        load: {
            filter: { id: APP_ICONS_ID_RE },

            handler() {
                return state.appIconsModule ?? undefined;
            },
        },

        outputOptions(options) {
            if (state.isSearchPathOnly || findIconFiles(state).length === 0) {
                return;
            }

            return prependBanner(options, xdgDataDirsBanner);
        },
    };
}

export { gtkxIcons };
