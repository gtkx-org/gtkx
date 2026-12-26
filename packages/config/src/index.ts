/**
 * Defines and merges a project's `gtkx.config.ts`.
 *
 * @packageDocumentation
 */
export {
    type AgentsOptions,
    type ApplicationConfig,
    type Config,
    type ConfigInput,
    defineConfig,
    type DeprecationsOptions,
    type ElementConfigOptions,
    type ElementPropsExport,
    type ElementsOptions,
    type FutureOptions,
    type GlitterOptions,
    type McpOptions,
    mergeConfig,
    type ModuleExport,
    type ReactCompilerOptions,
    type ResolvedConfig,
    type ViteOptions,
} from "./config.ts";
export type { ControlledProp } from "./controlled-props.ts";
export {
    type DeployAppImageOptions,
    type DeployAppImageSigningOptions,
    type DeployBrandingOptions,
    type DeployDebOptions,
    type DeployDebPackageRelationOptions,
    type DeployDebSigningOptions,
    type DeployDesktopActionOptions,
    type DeployDeveloperOptions,
    type DeployExtraFileOptions,
    type DeployFileAssociationOptions,
    type DeployFlatpakOptions,
    type DeployFlatpakSigningOptions,
    type DeployFlatpakSourceOptions,
    type DeployNodeOptions,
    type DeployOptions,
    type DeployPackageRelationOptions,
    type DeployRelationsOptions,
    type DeployReleaseOptions,
    type DeployRpmOptions,
    type DeployRpmSigningOptions,
    type DeployScreenshotOptions,
    type DeployScriptsOptions,
    type DeploySigningOptions,
    type DeployToolsOptions,
} from "./deploy.ts";
export { type ConfigLoader, type LoadConfigOptions, type LoadedConfig, loadConfig } from "./loader.ts";
