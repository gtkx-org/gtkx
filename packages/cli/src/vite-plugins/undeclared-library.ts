import type { StoreOptions } from "@gtkx/codegen";
import type { ConfigLoader } from "@gtkx/config";
import type { Plugin, UserConfig } from "vite";
import { discoverGirNamespaces, resolveStore } from "@gtkx/codegen";
import { resolveProjectGirPath, storeViewDir } from "@gtkx/codegen/internal";
import { createConfigLoader, resolveGlitterVersion, viteProjectRoot } from "@gtkx/config/internal";
import { GLITTER_LIBRARIES } from "@gtkx/utils";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

type ProjectSettings = {
    girPath: string[];
    libraries: string[];
    isCodegenDisabled: boolean;
};

type PluginState = {
    root: string;
    loadConfig: ConfigLoader;
    settings: ProjectSettings | null;
    stores: Map<string, StoreOptions | null>;
};

type GeneratedModule = {
    source: string;
    kind: string;
    namespace: string;
    importer: string;
};

const GENERATED_MODULE_PATTERN = /^@gtkx\/(gi|jsx)\/([a-z0-9]+)$/;
const DEFAULT_LIBRARY_NAMESPACES: Set<string> = new Set(["adw", "gtk"]);

const loadProjectSettings = async (state: PluginState): Promise<ProjectSettings> => {
    if (state.settings === null) {
        const { config } = await state.loadConfig.load(state.root);
        const girPath = await resolveProjectGirPath(config, state.root);
        const glitterLibraries = resolveGlitterVersion(config) === null ? [] : GLITTER_LIBRARIES;
        state.settings = {
            girPath,
            libraries: [...glitterLibraries, ...discoverGirNamespaces(girPath)],
            isCodegenDisabled: config.codegen === false,
        };
    }

    return state.settings;
};

const getNamespace = (identifier: string): string => identifier.slice(0, identifier.indexOf("-")).toLowerCase();

const findGirIdentifier = ({ libraries }: ProjectSettings, namespace: string): string | undefined =>
    libraries.find((identifier) => getNamespace(identifier) === namespace);

const parseGeneratedModule = (source: string, importer: string | undefined): GeneratedModule | null => {
    const matched = GENERATED_MODULE_PATTERN.exec(source);
    const kind = matched?.[1];
    const namespace = matched?.[2];

    if (kind === undefined || namespace === undefined) {
        return null;
    }

    return { source, kind, namespace, importer: importer ?? "the project's sources" };
};

const resolveStoreOptions = (root: string, kind: string): StoreOptions | null => {
    try {
        const store = resolveStore(root);

        return kind === "gi" ? store.gi : store.jsx;
    } catch {
        return null;
    }
};

const loadStoreOptions = (state: PluginState, kind: string): StoreOptions | null => {
    if (!state.stores.has(kind)) {
        state.stores.set(kind, resolveStoreOptions(state.root, kind));
    }

    return state.stores.get(kind) ?? null;
};

const hasStoreModule = (storeDir: string, exportKey: string): boolean => {
    const manifest = join(storeDir, "package.json");

    if (!existsSync(manifest)) {
        return false;
    }

    const { exports } = JSON.parse(readFileSync(manifest, "utf8")) as { exports?: Record<string, unknown> };

    return exports?.[exportKey] !== undefined;
};

const unreachableStoreError = (generated: GeneratedModule, options: StoreOptions): Error => {
    const provided = `"${generated.namespace}"`;

    return new Error(
        `Cannot resolve "${generated.source}": the generated store in ${options.storeDir} does provide ` +
            `${provided}, but its link at ${options.linkDir} is not on the module resolution path of ` +
            `${generated.importer}. Codegen writes the store into the node_modules the installed @gtkx packages ` +
            "resolve from; install them where the importing file reaches them, then run gtkx codegen again.",
    );
};

const undeclaredLibraryError = (source: string, namespace: string, settings: ProjectSettings): Error => {
    const identifier = findGirIdentifier(settings, namespace);

    if (identifier === undefined) {
        return new Error(
            `Cannot resolve "${source}": the binding store has no "${namespace}" module, and no ` +
                `GIR data for it was found in [${settings.girPath.join(", ")}]. If "${namespace}" is a library, install ` +
                "its gobject-introspection data package. Adw-1 is bound by default and pulls in Gtk-4.0; add only other " +
                "GIR identifiers to `libraries` in gtkx.config.ts. Otherwise run gtkx codegen to regenerate the store.",
        );
    }

    if (DEFAULT_LIBRARY_NAMESPACES.has(namespace)) {
        return new Error(
            `Cannot resolve "${source}": the "${identifier}" bindings have not been generated. ` +
                "The Adwaita and GTK namespaces are generated implicitly; run gtkx dev or gtkx build again.",
        );
    }

    return new Error(
        `Cannot resolve "${source}": the "${identifier}" bindings have not been generated. ` +
            `Add "${identifier}" to \`libraries\` in gtkx.config.ts, then run gtkx dev or gtkx build again.`,
    );
};

const reusedStoreError = (source: string, namespace: string, settings: ProjectSettings): Error => {
    const identifier = findGirIdentifier(settings, namespace) ?? namespace;
    const remedy = DEFAULT_LIBRARY_NAMESPACES.has(namespace)
        ? "Run gtkx codegen in the project that generates the binding store"
        : `Add "${identifier}" to \`libraries\` in the project that generates the binding store and run gtkx codegen there`;

    return new Error(
        `Cannot resolve "${source}": the installed binding store has no "${identifier}" bindings, and this ` +
            "project reuses that store without generating bindings (`codegen: false`), so its own `libraries` " +
            `are not generated. ${remedy}, or remove \`codegen: false\` from gtkx.config.ts.`,
    );
};

const unsharedLibraryError = (generated: GeneratedModule, settings: ProjectSettings): Error => {
    const identifier = findGirIdentifier(settings, generated.namespace) ?? generated.namespace;

    return new Error(
        `Cannot resolve "${generated.source}" from ${generated.importer}: "${identifier}" is not in this ` +
            "project's `libraries`. Another project sharing the generated bindings declares it, but a project, " +
            "and every package it uses, can import only the libraries the project declares and their dependencies. " +
            `Add "${identifier}" to \`libraries\` in gtkx.config.ts, then run gtkx dev or gtkx build again.`,
    );
};

const isOutsideView = (root: string, options: StoreOptions, namespace: string): boolean => {
    const viewDir = storeViewDir(root, options);

    return (
        viewDir !== null &&
        existsSync(join(viewDir, "package.json")) &&
        !existsSync(join(viewDir, namespace, "index.js"))
    );
};

const unavailableModuleError = async (
    state: PluginState,
    generated: GeneratedModule,
    resolverError?: unknown,
): Promise<unknown> => {
    const options = loadStoreOptions(state, generated.kind);
    const exportKey = `./${generated.namespace}`;

    if (options === null || !hasStoreModule(options.storeDir, exportKey)) {
        const settings = await loadProjectSettings(state);

        return settings.isCodegenDisabled
            ? reusedStoreError(generated.source, generated.namespace, settings)
            : undeclaredLibraryError(generated.source, generated.namespace, settings);
    }

    if (isOutsideView(state.root, options, generated.namespace)) {
        return unsharedLibraryError(generated, await loadProjectSettings(state));
    }

    return resolverError ?? unreachableStoreError(generated, options);
};

function gtkxUndeclaredLibrary(loadConfig: ConfigLoader = createConfigLoader()): Plugin {
    const state: PluginState = {
        root: "",
        loadConfig,
        settings: null,
        stores: new Map(),
    };

    return {
        name: "gtkx:undeclared-library",
        enforce: "pre",

        config(config: UserConfig) {
            state.root = viteProjectRoot(config);
        },

        resolveId: {
            filter: { id: GENERATED_MODULE_PATTERN },

            async handler(source, importer, options) {
                const generated = parseGeneratedModule(source, importer);

                if (generated === null) {
                    return;
                }

                const resolved = await this.resolve(source, importer, { ...options, skipSelf: true }).catch(
                    async (error: unknown) => {
                        throw await unavailableModuleError(state, generated, error);
                    },
                );
                const store = loadStoreOptions(state, generated.kind);

                if (resolved === null || (store !== null && isOutsideView(state.root, store, generated.namespace))) {
                    throw await unavailableModuleError(state, generated);
                }
            },
        },
    };
}

export { gtkxUndeclaredLibrary };
