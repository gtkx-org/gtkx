export { configDependenciesFor, loadConfigModule } from "./config-dependencies.ts";
export { createConfigReloader } from "./config-reloader.ts";
export { configCandidatePaths } from "./config-source.ts";
export type { McpSettings, ResolvedReactCompilerOptions } from "./config.ts";
export {
    APPLICATION_ID_MAX_LENGTH,
    FUTURE_FLAGS,
    isAgentReferenceEnabled,
    isAgentRulesEnabled,
    isGlitterEnabled,
    isValidApplicationId,
    LIBRARY_APPLICATION_ID,
    resolveAcceptedChildTypes,
    resolveControlledProps,
    resolveElementComponents,
    resolveElementProps,
    resolveFuture,
    resolveLazyElements,
    resolveMcpSettings,
    resolveOmittedProps,
    resolveReactCompilerOptions,
} from "./config.ts";
export { GIR_DIRECTORY, resolveGirDirs, resolveTypelibPath } from "./gir-path.ts";
export {
    GLITTER_LOADER_FILENAME,
    resolveGlitterArgs,
    resolveGlitterDirs,
    resolveGlitterGirPath,
    resolveGlitterLibraries,
    resolveGlitterPackage,
} from "./glitter.ts";
export { createConfigLoader } from "./loader.ts";
export { assertSupportedNodeVersion, DEFAULT_NODE_VERSION, MINIMUM_NODE_VERSION } from "./node-version.ts";
export { resourceBasePath } from "./resource-base-path.ts";
export { declaredTranslationDomain } from "./translation-domain.ts";
export { GTKX_ELEMENTS_VIRTUAL_ID, renderConfigModule } from "./virtual.ts";
export { viteProjectRoot } from "./vite-root.ts";
