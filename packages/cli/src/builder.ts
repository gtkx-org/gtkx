import { loadConfig } from "@gtkx/config";
import { isGlitterEnabled, resolveGlitterDirs } from "@gtkx/config/internal";
import { join, posix, relative, resolve } from "node:path";
import { type InlineConfig, mergeConfig, type Rolldown, build as viteBuild } from "vite";
import { configDigest, createBuildManifestCollector } from "./internal/build-manifest.js";
import { projectViteOptions } from "./internal/project-vite-options.js";
import { gtkxBuildManifest } from "./vite-plugins/build-manifest.js";
import { gtkxBundleLoader } from "./vite-plugins/bundle-loader.js";
import { gtkxCreatedRequire } from "./vite-plugins/created-require.js";
import { BUNDLE_FILENAME, ESM_EXTENSION } from "./vite-plugins/esm-extension.js";
import { gtkxFinishWrites } from "./vite-plugins/finish-writes.js";
import { gtkxVitePlugins } from "./vite-plugins/index.js";
import { gtkxLazyChunks } from "./vite-plugins/lazy-chunks.js";
import { gtkxNative } from "./vite-plugins/native.js";
import { gtkxNodeResolution } from "./vite-plugins/node-resolution.js";
import { gtkxReactDirectives } from "./vite-plugins/react-directives.js";
import { gtkxSelfContained } from "./vite-plugins/self-contained.js";
import { gtkxWorker } from "./vite-plugins/worker.js";

type BuildOptions = {
    entry: string;
    configFile?: string | undefined;
    shouldPreserveI18nMetadata?: boolean | undefined;
    vite?: InlineConfig | undefined;
};

const BUILD_MODE = "production";
const DEFAULT_OUT_DIR = "dist";
const DEFAULT_ASSETS_DIR = "assets";

const buildDefaults: InlineConfig = {
    build: {
        ssrEmitAssets: true,
        outDir: DEFAULT_OUT_DIR,
        minify: true,
        cssMinify: false,
        rolldownOptions: {
            output: {
                minify: { compress: true, mangle: true, codegen: { removeWhitespace: false } },
            },
        },
    },
};

const projectRelative = (root: string, path: string): string =>
    posix.normalize(relative(root, resolve(root, path)).replaceAll("\\", "/"));

const outputOptions = (assetsDir: string): Rolldown.OutputOptions => {
    const chunkFileNames = posix.join(assetsDir, `[name]${ESM_EXTENSION}`);

    return {
        format: "es",
        entryFileNames: chunkFileNames,
        chunkFileNames,
        keepNames: true,
        minifyInternalExports: false,
    };
};

const forcedConfig = async (options: BuildOptions, root: string, assetsDir: string): Promise<InlineConfig> => {
    const { entry, shouldPreserveI18nMetadata = true } = options;
    const buildManifest = createBuildManifestCollector();
    const loadedConfig = await loadConfig(root, { mode: BUILD_MODE, configFile: options.configFile });
    const shouldEmitSourceMaps = loadedConfig.config.sourceMaps === true;
    const glitterDirs = await resolveGlitterDirs(loadedConfig.config, root, process.arch);
    const isGlitterUndecided = loadedConfig.config.glitter === undefined && !isGlitterEnabled(loadedConfig.config);
    const projectOptions = projectViteOptions(loadedConfig.config);

    const buildConfigIdentity = {
        configFile: projectRelative(root, loadedConfig.configFile),
        configDigest: configDigest(loadedConfig.config),
        entry: projectRelative(root, entry),
    };

    return {
        ...projectOptions,
        mode: BUILD_MODE,
        define: {
            "process.env.NODE_ENV": JSON.stringify(BUILD_MODE),
        },
        plugins: [
            projectOptions.plugins,
            ...gtkxVitePlugins({
                mode: BUILD_MODE,
                entryPath: entry,
                buildManifest,
                shouldPreserveI18nMetadata,
                configFile: options.configFile,
            }),
            gtkxWorker(root),
            gtkxNative(root, glitterDirs, isGlitterUndecided),
            gtkxCreatedRequire(),
            gtkxBuildManifest(buildManifest, buildConfigIdentity),
            gtkxBundleLoader(resolve(root, entry), shouldEmitSourceMaps),
            gtkxLazyChunks(),
            gtkxReactDirectives(),
            gtkxNodeResolution(),
            gtkxSelfContained(root),
            gtkxFinishWrites(),
        ],
        build: {
            ssr: entry,
            assetsInlineLimit: 0,
            ...(shouldEmitSourceMaps && { sourcemap: true }),
            rolldownOptions: {
                cwd: root,
                experimental: { attachDebugInfo: "none", resolveNewUrlToAsset: true },
                output: outputOptions(assetsDir),
            },
        },
    };
};

const buildProduction = async (options: BuildOptions): Promise<string> => {
    const viteConfig = options.vite;
    const root = resolve(viteConfig?.root ?? process.cwd());
    const assetsDir = viteConfig?.build?.assetsDir ?? DEFAULT_ASSETS_DIR;
    const forced = await forcedConfig(options, root, assetsDir);
    const merged: InlineConfig = mergeConfig(mergeConfig(buildDefaults, viteConfig ?? {}), forced);
    await viteBuild({ ...merged, ssr: { ...merged.ssr, noExternal: true } });

    return join(merged.build?.outDir ?? DEFAULT_OUT_DIR, BUNDLE_FILENAME);
};

const build = async (options: BuildOptions): Promise<string> => {
    const callerNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = BUILD_MODE;

    try {
        return await buildProduction(options);
    } finally {
        if (callerNodeEnv === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = callerNodeEnv;
        }
    }
};

export { build };
