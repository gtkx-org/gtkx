/**
 * Vite plugin that serves the project's resolved `gtkx.config.ts` as `virtual:gtkx-config`, and the registration of
 * the element behaviors it configures as `virtual:gtkx-elements`.
 *
 * @packageDocumentation
 */
import type { Plugin, UserConfig } from "vite";
import { BINDINGS_FUTURE_RE } from "@gtkx/utils";
import { resolve } from "node:path";
import type { ResolvedConfig } from "./config.ts";
import { type ConfigLoader, createConfigLoader } from "./loader.ts";
import {
    BINDINGS_FUTURE_MODULE,
    GTKX_CONFIG_VIRTUAL_ID,
    GTKX_ELEMENTS_VIRTUAL_ID,
    renderConfigModule,
    renderElementsModule,
    RESOLVED_GTKX_CONFIG_VIRTUAL_ID,
    RESOLVED_GTKX_ELEMENTS_VIRTUAL_ID,
} from "./virtual.ts";
import { viteProjectRoot } from "./vite-root.ts";

type PluginState = {
    root: string;
};

type VirtualModuleOptions = Pick<
    Parameters<typeof createConfigPlugin>[0],
    "localeDir" | "namespaceDomains" | "applicationId"
>;

const VIRTUAL_IDS: Record<string, string> = {
    [GTKX_CONFIG_VIRTUAL_ID]: RESOLVED_GTKX_CONFIG_VIRTUAL_ID,
    [GTKX_ELEMENTS_VIRTUAL_ID]: RESOLVED_GTKX_ELEMENTS_VIRTUAL_ID,
};

const VIRTUAL_ID_RE = new RegExp(`^(${GTKX_CONFIG_VIRTUAL_ID}|${GTKX_ELEMENTS_VIRTUAL_ID})$`);

const RESOLVED_VIRTUAL_ID_RE = new RegExp(
    `^(${RESOLVED_GTKX_CONFIG_VIRTUAL_ID}|${RESOLVED_GTKX_ELEMENTS_VIRTUAL_ID})$`,
);

const resolveVirtualId = (id: string): string | null => VIRTUAL_IDS[id] ?? null;

const loadVirtualModule = async (
    id: string,
    loadConfig: ConfigLoader,
    state: PluginState,
    { localeDir, namespaceDomains, applicationId }: VirtualModuleOptions,
): Promise<string | undefined> => {
    if (id === RESOLVED_GTKX_ELEMENTS_VIRTUAL_ID) {
        return renderElementsModule(await loadConfig.resolve(state.root));
    }

    if (id !== RESOLVED_GTKX_CONFIG_VIRTUAL_ID) {
        return undefined;
    }

    const config = await loadConfig.resolve(state.root);

    return renderConfigModule(
        config,
        localeDir == null ? null : resolve(state.root, localeDir),
        namespaceDomains?.(state.root, config),
        applicationId,
    );
};

/**
 * Creates a Vite plugin serving `virtual:gtkx-config`, the module with the project's resolved
 * `gtkx.config.ts`, and `virtual:gtkx-elements`, which registers the element behaviors of the module that
 * `elements.behaviors` names and the components that `elements.config` names with `@gtkx/react`, and is empty when they
 * name none. The code that creates the app's root or starts a test file imports `virtual:gtkx-elements` ahead of its
 * own imports.
 */
const createConfigPlugin = (options: {
    /** Name the plugin is registered under in Vite. */
    name: string;
    /** Loader the configuration is resolved through, defaulting to a fresh caching loader. */
    loadConfig?: ConfigLoader;
    /** Catalog directory for development or tests, resolved relative to the project root. */
    localeDir?: string | null | undefined;
    /**
     * Gives the gettext domain of each i18next namespace that has catalogs of its own, such as a component library's,
     * for the project root and its resolved configuration. Without it, every namespace uses the project's domain.
     */
    namespaceDomains?: ((root: string, config: ResolvedConfig) => Record<string, string>) | undefined;
    /** Application ID the module exports when the project runs under one other than the configuration's. */
    applicationId?: string | undefined;
    /** Extra Vite configuration contributed from the plugin's `config` hook, given the user's own configuration. */
    config?: (config: UserConfig) => Promise<Omit<UserConfig, "plugins">>;
}): Plugin => {
    const loadConfig = options.loadConfig ?? createConfigLoader();
    const state: PluginState = { root: process.cwd() };

    return {
        name: options.name,
        config(config: UserConfig) {
            state.root = viteProjectRoot(config);

            return options.config?.(config);
        },
        resolveId: {
            filter: { id: VIRTUAL_ID_RE },
            handler: resolveVirtualId,
        },
        load: {
            filter: { id: RESOLVED_VIRTUAL_ID_RE },
            handler: (id: string) => loadVirtualModule(id, loadConfig, state, options),
        },
        transform: {
            filter: { id: BINDINGS_FUTURE_RE },
            handler: () => ({ code: BINDINGS_FUTURE_MODULE, map: null }),
        },
    };
};

export default createConfigPlugin;
