import type { ConfigLoader } from "@gtkx/config";
import type { Plugin } from "vite";
import { createConfigLoader } from "@gtkx/config/internal";
import createConfigPlugin from "@gtkx/config/vite-plugin";
import type { BuildManifestCollector } from "../internal/build-manifest.js";
import { namespaceDomains, resolveCatalogProject } from "../i18n/catalogs.js";
import { createProjectStaging, type ProjectStaging } from "../internal/project-staging.js";
import { gtkxAssetImports } from "./asset-imports.js";
import { gtkxBuiltUrl } from "./built-url.js";
import { gtkxCss } from "./css.js";
import { gtkxElements } from "./elements.js";
import { gtkxFont } from "./font.js";
import { type CatalogWriteListener, gtkxI18n } from "./i18n.js";
import { gtkxIcons } from "./icons.js";
import { gtkxProjectLibraries } from "./project-libraries.js";
import { gtkxReactCompiler } from "./react-compiler.js";
import { gtkxResources } from "./resources.js";
import { gtkxSettings } from "./settings.js";
import { gtkxStoreLinks } from "./store-links.js";
import { gtkxUndeclaredLibrary } from "./undeclared-library.js";

type GtkxVitePluginOptions = {
    applicationId?: string | undefined;
    buildManifest?: BuildManifestCollector | undefined;
    configFile?: string | undefined;
    entryPath?: string | undefined;
    loadConfig?: ConfigLoader | undefined;
    mode?: string | undefined;
    onCatalogsWritten?: CatalogWriteListener | undefined;
    shouldPreserveI18nMetadata?: boolean | undefined;
    shouldWarnGraduatedFuture?: boolean | undefined;
    staging?: ProjectStaging | undefined;
    localeDir?: string | null | undefined;
};

const createPluginConfigLoader = (options: GtkxVitePluginOptions): ConfigLoader => {
    const { mode, configFile, shouldWarnGraduatedFuture } = options;

    return createConfigLoader({
        ...(mode !== undefined && { mode }),
        ...(configFile !== undefined && { configFile }),
        ...(shouldWarnGraduatedFuture !== undefined && { shouldWarnGraduatedFuture }),
    });
};

const gtkxVitePlugins = (options: GtkxVitePluginOptions = {}): Plugin[] => {
    const {
        applicationId,
        buildManifest,
        entryPath,
        loadConfig = createPluginConfigLoader(options),
        mode,
        onCatalogsWritten,
        shouldPreserveI18nMetadata = true,
        staging = createProjectStaging(),
        localeDir,
    } = options;

    return [
        createConfigPlugin({
            name: "gtkx:config",
            loadConfig,
            localeDir,
            applicationId,
            namespaceDomains: (root, config) => namespaceDomains(resolveCatalogProject(root, config.translationDomain)),
        }),
        ...(entryPath === undefined
            ? []
            : [
                  gtkxElements(loadConfig, entryPath),
                  gtkxI18n({
                      entryPath,
                      loadConfig,
                      onCatalogsWritten,
                      shouldPreserveMetadataMessages: shouldPreserveI18nMetadata,
                      shouldRecoverExtractionErrors: mode === "development",
                  }),
              ]),
        gtkxStoreLinks(),
        gtkxProjectLibraries(),
        gtkxUndeclaredLibrary(loadConfig),
        gtkxSettings(loadConfig, { buildManifest, entryPath, schemaDir: staging.schemas }),
        gtkxIcons(loadConfig, entryPath),
        gtkxAssetImports(),
        gtkxBuiltUrl(),
        gtkxFont(loadConfig, staging.fonts),
        gtkxResources(loadConfig),
        gtkxCss(),
        gtkxReactCompiler(loadConfig),
    ];
};

export { gtkxVitePlugins };
