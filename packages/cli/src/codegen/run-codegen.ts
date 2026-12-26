import { resolveStore } from "@gtkx/codegen";
import {
    acquireStoreLocks,
    generateBindings,
    getShadowingStorePaths,
    readGiStoreInputFiles,
    sweepProjectStaging,
} from "@gtkx/codegen/internal";
import type { Config, LoadConfigOptions } from "@gtkx/config";
import {
    configCandidatePaths,
    createConfigReloader,
    isAgentReferenceEnabled,
    isAgentRulesEnabled,
    resolveGlitterArgs,
} from "@gtkx/config/internal";
import { errorMessage, info, warn } from "@gtkx/utils";
import { existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { packageManagers } from "nypm";
import { resolveCatalogProject, synchronizeCatalogs } from "../i18n/catalogs.js";
import { emitSourceTypes, extractSourceCatalog, scanSourceMessages } from "../i18n/source-messages.js";
import { clearI18nTypes } from "../i18n/types.js";
import { removeAgentRules, upsertAgentRules } from "../internal/agent-rules.js";
import { exitOnSignal } from "../internal/exit-on-signal.js";
import { createSchemaEnv } from "../settings/schema.js";
import { warnMissingSchemaTypesOption } from "../settings/schema-types-option.js";
import { REFERENCE_PATH, type ReferenceResult, writeReference } from "./reference.js";
import { checkBindingSettings, type CodegenContext, resolveCodegenContext } from "./store-resolver.js";

type I18nOptions = {
    shouldUpdateCatalogs?: boolean | undefined;
    /**
     * Whether a signal during the message extraction removes its staging folders before it ends the process. Set it in
     * a command that does not handle signals yet. It does not cover the generation of bindings, which blocks the thread
     * and would delay the handler.
     */
    shouldExitOnSignal?: boolean | undefined;
};

type RunCodegenOptions = I18nOptions & {
    cwd: string;
    resolved: LoadedConfig;
    isForced?: boolean;
    lockTimeoutMs?: number | undefined;
    onRegenerate?: ((isMissing: boolean) => void) | undefined;
};

type LoadedConfig = Pick<CodegenContext, "config" | "configFile" | "isApplication" | "translationDomain">;

type RunCodegenResult = {
    isRegenerated: boolean;
    namespaces: number;
    intrinsicElements: number;
    duration: number;
    girPath: string[];
    configFile: string;
    libraries: string[];
    reference?: ReferenceResult | undefined;
};

type EnsureGeneratedOptions = I18nOptions & {
    shouldAnnounce?: boolean;
    lockTimeoutMs?: number | undefined;
    mode?: string;
    configFile?: string | undefined;
    defaultApplicationId?: string | undefined;
};

const removeStores = (paths: string[]): void => {
    for (const path of paths) {
        rmSync(path, { recursive: true, force: true });
    }
};

const removeShadowingStores = (cwd: string, config: Config): void => {
    sweepProjectStaging(cwd);
    removeStores(getShadowingStorePaths(cwd, config.codegen !== false));
};

const disabledCodegenResult = (configFile: string): RunCodegenResult => ({
    isRegenerated: false,
    namespaces: 0,
    intrinsicElements: 0,
    duration: 0,
    girPath: [],
    configFile,
    libraries: [],
});

const runCodegen = async (options: RunCodegenOptions): Promise<RunCodegenResult> => {
    const { cwd } = options;
    const { config, configFile, isApplication, translationDomain } = options.resolved;
    await syncI18n(cwd, translationDomain, options);
    const { schemaFiles, errors } = createSchemaEnv(cwd, config.settingsSchemas ?? []).emit();

    for (const error of errors) {
        warn(errorMessage(error));
    }

    if (schemaFiles.length > 0) {
        warnMissingSchemaTypesOption(cwd);
    }

    removeShadowingStores(cwd, config);

    if (config.codegen === false) {
        return disabledCodegenResult(configFile);
    }

    const result = await generateBindings({
        cwd,
        config,
        configFile,
        isForced: options.isForced === true,
        lockTimeoutMs: options.lockTimeoutMs,
        onRegenerate: options.onRegenerate,
    });
    const { girPath, libraries, store } = result;
    const releaseProject = await acquireStoreLocks([join(cwd, dirname(REFERENCE_PATH))], options.lockTimeoutMs);

    try {
        const reference = await writeReference({
            root: cwd,
            config,
            girPath,
            libraries,
            isForced: options.isForced === true,
            isEnabled: isAgentReferenceEnabled(config, isApplication),
            declarationDir: store.giStoreDir,
        });

        if (isAgentRulesEnabled(config, isApplication)) {
            await upsertAgentRules(cwd, isAgentReferenceEnabled(config, isApplication));
        } else {
            removeAgentRules(cwd);
        }

        return {
            isRegenerated: result.isRegenerated,
            namespaces: result.namespaces,
            intrinsicElements: result.intrinsicElements,
            duration: result.duration,
            girPath,
            configFile,
            libraries,
            reference,
        };
    } finally {
        releaseProject();
    }
};

const syncI18n = async (
    root: string,
    domain: string,
    { shouldUpdateCatalogs = true, shouldExitOnSignal = false }: I18nOptions,
): Promise<void> => {
    using _signals = shouldExitOnSignal ? exitOnSignal() : undefined;
    const project = resolveCatalogProject(root, domain);

    if (project === null) {
        clearI18nTypes(root);

        return;
    }

    const messages = scanSourceMessages(project);

    if (!shouldUpdateCatalogs) {
        await emitSourceTypes(messages);

        return;
    }

    await extractSourceCatalog(messages);
    synchronizeCatalogs(project);
};

const announceRegeneration = (isMissing: boolean): void =>
    info(`generated bindings ${isMissing ? "missing" : "out of date"}; running codegen...`);

const generate = async (context: CodegenContext, options: EnsureGeneratedOptions): Promise<boolean> => {
    const result = await runCodegen({
        cwd: context.root,
        lockTimeoutMs: options.lockTimeoutMs,
        resolved: context,
        shouldUpdateCatalogs: options.shouldUpdateCatalogs,
        shouldExitOnSignal: options.shouldExitOnSignal,
        onRegenerate: options.shouldAnnounce ? announceRegeneration : undefined,
    });

    return result.isRegenerated;
};

const ensureGeneratedIn = async (context: CodegenContext, options: EnsureGeneratedOptions = {}): Promise<boolean> =>
    generate(context, options);

const ensureGenerated = async (cwd: string, options: EnsureGeneratedOptions = {}): Promise<boolean> =>
    generate(
        await resolveCodegenContext(cwd, {
            mode: options.mode,
            configFile: options.configFile,
            defaultApplicationId: options.defaultApplicationId,
        }),
        options,
    );

const LOCKFILE_NAMES = packageManagers.flatMap(({ lockFile }) => lockFile ?? []);

const findLockfiles = (cwd: string): string[] => {
    const directory = resolve(cwd);
    const found = LOCKFILE_NAMES.map((name) => join(directory, name)).filter(existsSync);
    const parent = dirname(directory);

    return found.length > 0 || parent === directory ? found : findLockfiles(parent);
};

const resolveConfigWatch = async (
    cwd: string,
    options: Pick<LoadConfigOptions, "configFile" | "defaultApplicationId" | "mode">,
    initialDependencies: string[] = [],
): Promise<{
    paths: string[];
    inputs: string[];
    resolvePaths: () => string[];
    resolveInputs: () => string[];
    regenerate: () => Promise<{ paths: string[]; execArgv: string[]; deployOutDir: string | undefined }>;
}> => {
    const { reload, resolvePaths: resolveSelectedPaths } = await createConfigReloader(
        cwd,
        options,
        initialDependencies,
    );
    const resolvePaths = (): string[] => [
        ...new Set([...resolveSelectedPaths(), ...configCandidatePaths(cwd).filter(existsSync)]),
    ];
    const resolveInputs = (): string[] => [
        ...readGiStoreInputFiles(resolveStore(cwd).gi.storeDir),
        ...findLockfiles(cwd),
    ];

    return {
        paths: resolvePaths(),
        inputs: resolveInputs(),
        resolvePaths,
        resolveInputs,
        regenerate: async () => {
            const loaded = await reload();
            await checkBindingSettings(cwd, loaded, options);
            const execArgv = await resolveGlitterArgs(loaded.config, cwd);
            await runCodegen({ cwd, resolved: loaded, onRegenerate: () => info("regenerating bindings...") });

            return { paths: resolvePaths(), execArgv, deployOutDir: loaded.config.deploy?.outDir };
        },
    };
};

export { runCodegen, ensureGenerated, ensureGeneratedIn, resolveConfigWatch, type RunCodegenResult };
