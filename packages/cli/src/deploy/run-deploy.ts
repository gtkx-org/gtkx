import { type ApplicationConfig, loadConfig } from "@gtkx/config";
import { info, warn } from "@gtkx/utils";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type {
    DeployArchName,
    DeployArtifact,
    DeployConfig,
    DeployManifest,
    DeployPayload,
    DeploySettings,
    DeployTarget,
    DeployTool,
} from "./types.js";
import { build as buildApp } from "../builder.js";
import { ensureGenerated } from "../codegen/run-codegen.js";
import { replaceCatalogTemplate } from "../i18n/catalog-template.js";
import {
    type CatalogProject,
    compileCatalogs,
    LOCALE_DIRNAME,
    requiresCatalogInitialization,
    resolveCatalogProject,
    synchronizeCatalogs,
} from "../i18n/catalogs.js";
import { extractSourceCatalogTo } from "../i18n/source-messages.js";
import { isGtkxBuildDirectory, prepareBuildOutDir, resolveBuildOutDir } from "../internal/build-output.js";
import { createStagingDirectory } from "../internal/output-directory.js";
import { discoverSourceFilesIn } from "../internal/source-imports.js";
import { uncoveredLibraries, unwrittenMinimums } from "./depends.js";
import { renderDesktopEntry } from "./freedesktop/desktop-entry.js";
import { extractMetadataMessages, localizeMetadata } from "./freedesktop/localize.js";
import { renderMetainfo } from "./freedesktop/metainfo.js";
import { renderMimePackage } from "./freedesktop/mime-package.js";
import { validateDesktopEntry, validateMetainfo } from "./freedesktop/validate.js";
import { resolveStagedAddon } from "./native-addon.js";
import type { NfpmPackager } from "./nfpm/config.js";
import { assertPortableRuntimeSource, resolveNodeRuntime } from "./node-runtime/index.js";
import { collectNotices } from "./notices/collect.js";
import { type StagedMetadata, stageOverlays, stagePayload } from "./payload/stage.js";
import { DEFAULT_TARGETS, parseTargetList, targetsFor } from "./registry.js";
import { archesFor, hostArchName, isHostArch, parseArchList } from "./settings/arch.js";
import { readBuildManifest } from "./settings/build-manifest.js";
import { resolveDeploySettings } from "./settings/index.js";
import { readPackageManifest } from "./settings/package-manifest.js";
import { prepareDeployOutDir } from "./settings/paths.js";
import { missingDeployError } from "./settings/starter.js";
import { finishArgsFor, hasDisplaySocket, runtimeLabelFor } from "./targets/flatpak-manifest.js";
import { assertStandaloneProject, detectPackageManager } from "./targets/flatpak-sources.js";
import {
    APPSTREAMCLI,
    assertTools,
    configuredNfpmTool,
    DESKTOP_FILE_VALIDATE,
    FLATPAK_NODE_GENERATOR,
    FLATPAK_NODE_GENERATOR_PNPM,
    MSGCAT,
    MSGFMT,
    MSGGREP,
    MSGINIT,
    MSGMERGE,
    probeTools,
    STRIP,
    TAR,
    warnMissingOptional,
    XGETTEXT,
} from "./tools.js";

type DeployOptions = {
    entry: string;
    cwd: string;
    configFile?: string | undefined;
    targets?: string | undefined;
    arches?: string | undefined;
    outDir?: string | undefined;
    shouldPrintManifests: boolean;
    shouldSkipBuild: boolean;
};

type LoadedDeployConfig = {
    config: ApplicationConfig;
    configFile: string;
    root: string;
    translationDomain: string;
    deploy: DeployConfig;
};

type DeployPlan = {
    loaded: LoadedDeployConfig;
    targets: DeployTarget[];
    arches: [DeployArchName, ...DeployArchName[]];
    project: CatalogProject | null;
};

type PreflightRequest = {
    plan: DeployPlan;
    settings: DeploySettings;
    shouldPrintManifests: boolean;
    shouldSkipBuild: boolean;
};

type BuildApplicationRequest = {
    options: DeployOptions;
    plan: DeployPlan;
    settings: DeploySettings;
    buildOutDir: string | null;
};

type BuildPayloadRequest = {
    options: DeployOptions;
    plan: DeployPlan;
    settings: DeploySettings;
    metadata: StagedMetadata;
};

type ArchRunRequest = {
    options: DeployOptions;
    plan: DeployPlan;
    arch: DeployArchName;
    metadata: StagedMetadata;
};

const BUILD_MODE = "production";
const BYTES_PER_MIB = 1024 * 1024;
const WEBKIT_LIBRARY = "WebKit-6.0";
const NETWORK_ARG = "--share=network";
const APPIMAGE_TARGET = "appimage";
const FLATPAK_TARGET = "flatpak";

const displayPath = (settings: DeploySettings, path: string): string => relative(settings.paths.root, path);
const megabytes = (size: number): string => (size / BYTES_PER_MIB).toFixed(1);

const writeManifest = (manifest: DeployManifest): void => {
    mkdirSync(dirname(manifest.path), { recursive: true });
    writeFileSync(manifest.path, manifest.contents);
};

const translationDomain = (project: CatalogProject | null): string | null =>
    project === null || project.catalogs.length === 0 ? null : project.domain;

const renderMetadata = (settings: DeploySettings, project: CatalogProject | null): StagedMetadata => ({
    desktopEntry: renderDesktopEntry(settings),
    metainfo: renderMetainfo(settings, translationDomain(project)),
    mimePackage: renderMimePackage(settings),
});

const isFlathubSubmission = (settings: DeploySettings, targets: DeployTarget[]): boolean =>
    settings.deploy.flatpak?.mode === "source" && targets.some((target) => target.name === FLATPAK_TARGET);

const validateMetadata = (settings: DeploySettings, metadata: StagedMetadata, areWarningsFatal: boolean): void => {
    const dir = settings.paths.metadata;
    mkdirSync(dir, { recursive: true });
    const desktopPath = join(dir, `${settings.applicationId}.desktop`);
    const metainfoPath = join(dir, `${settings.applicationId}.metainfo.xml`);
    writeFileSync(desktopPath, metadata.desktopEntry);
    writeFileSync(metainfoPath, metadata.metainfo);
    validateDesktopEntry(desktopPath);
    validateMetainfo(metainfoPath, areWarningsFatal);
    info("Validated the desktop entry and the metainfo");
};

const warnMissingDisplay = (settings: DeploySettings, finishArgs: string[]): void => {
    if (hasDisplaySocket(finishArgs)) {
        return;
    }

    warn(
        `The flatpak permissions grant no display socket, so ${settings.name} will start without a window. ` +
            "Grant one through `deploy.flatpak.finishArgs`, such as `--socket=wayland`.",
    );
};

const warnMissingNetwork = (settings: DeploySettings, finishArgs: string[]): void => {
    if (settings.deploy.flatpak?.finishArgs === undefined || finishArgs.includes(NETWORK_ARG)) {
        return;
    }

    if (!settings.libraries.includes(WEBKIT_LIBRARY)) {
        return;
    }

    warn(`This app declares ${WEBKIT_LIBRARY} but its flatpak permissions omit ${NETWORK_ARG}, so pages will not load`);
};

const warnFlatpakPermissions = (targets: DeployTarget[], settings: DeploySettings): void => {
    if (targets.every((target) => target.name !== FLATPAK_TARGET)) {
        return;
    }

    const finishArgs = finishArgsFor(settings);
    warnMissingDisplay(settings, finishArgs);
    warnMissingNetwork(settings, finishArgs);
};

const minimumSummary = (settings: DeploySettings): string =>
    settings.libraries
        .filter((library) => settings.minimumLibraryVersions[library] !== undefined)
        .map((library) => `${library} >= ${String(settings.minimumLibraryVersions[library])}`)
        .join(", ");

const warnAppImageMinimums = (settings: DeploySettings, summary: string): void => {
    warn(
        `An AppImage cannot declare a dependency, so nothing stops ${settings.name} from starting on a host ` +
            `whose libraries are older than the ones its bindings were generated against (${summary}). ` +
            "Publish that requirement alongside the AppImage, or build on the oldest host you support.",
    );
};

const warnFlatpakMinimums = (settings: DeploySettings, summary: string): void => {
    warn(
        `The flatpak bundles binaries built against ${summary}, but runs them on ` +
            `${runtimeLabelFor(settings)}, whose libraries are whatever that runtime ships. ` +
            'Set `deploy.flatpak.mode: "source"` to build inside the runtime instead.',
    );
};

const warnUnusedMinimums = (settings: DeploySettings): void => {
    const minimums = settings.deploy.minimumLibraryVersions;

    if (minimums === undefined) {
        return;
    }

    const unused = Object.keys(minimums).filter((library) => !settings.libraries.includes(library));

    if (unused.length === 0) {
        return;
    }

    warn(
        `\`deploy.minimumLibraryVersions\` names ${unused.join(", ")}, which the app does not load from the system, ` +
            "so those minimums change nothing.",
    );
};

const warnUncoveredLibraries = (targets: DeployTarget[], settings: DeploySettings, packager: NfpmPackager): void => {
    const uncovered = uncoveredLibraries(settings, packager);

    if (uncovered.length === 0 || targets.every((target) => target.name !== packager)) {
        return;
    }

    const listed = uncovered
        .map(({ library, sharedLibraries }) => `${library} (${sharedLibraries.join(", ")})`)
        .join(", ");
    warn(
        `The ${packager} package depends on no package that provides ${listed}, so ${settings.name} fails to start ` +
            `where those shared libraries are missing. List the packages that ship them in \`deploy.depends.${packager}\`.`,
    );
};

const warnUnwrittenMinimums = (targets: DeployTarget[], settings: DeploySettings, packager: NfpmPackager): void => {
    const unwritten = unwrittenMinimums(settings, packager);

    if (unwritten.length === 0 || targets.every((target) => target.name !== packager)) {
        return;
    }

    warn(
        `The ${packager} package does not require ${unwritten.join(", ")}: GTKX writes ` +
            "`deploy.minimumLibraryVersions` only for GTK and libadwaita, whose package names it knows. Add the " +
            `package that ships each of these libraries, with its minimum version, to \`deploy.depends.${packager}\`.`,
    );
};

const isPrebuiltFlatpak = (targets: DeployTarget[], settings: DeploySettings): boolean =>
    targets.some((target) => target.name === FLATPAK_TARGET) && settings.deploy.flatpak?.mode !== "source";

const warnLibraryMinimums = (targets: DeployTarget[], settings: DeploySettings): void => {
    const summary = minimumSummary(settings);

    if (summary.length > 0 && targets.some((target) => target.name === APPIMAGE_TARGET)) {
        warnAppImageMinimums(settings, summary);
    }

    if (summary.length > 0 && isPrebuiltFlatpak(targets, settings)) {
        warnFlatpakMinimums(settings, summary);
    }

    warnUnusedMinimums(settings);
};

const sourceModeTools = (targets: DeployTarget[], settings: DeploySettings): DeployTool[] => {
    const isFlatpakSource = settings.deploy.flatpak?.mode === "source";

    if (!isFlatpakSource || targets.every((target) => target.name !== FLATPAK_TARGET)) {
        return [];
    }

    return detectPackageManager(settings) === "pnpm" ? [FLATPAK_NODE_GENERATOR_PNPM] : [FLATPAK_NODE_GENERATOR];
};

const NFPM_TARGETS = new Set(["deb", "rpm"]);

const packagingToolsFor = (targets: DeployTarget[], settings: DeploySettings): DeployTool[] => {
    const nfpm = settings.deploy.tools?.nfpm;

    if (nfpm === undefined || targets.every((target) => !NFPM_TARGETS.has(target.name))) {
        return [];
    }

    return [configuredNfpmTool(settings.paths.root, nfpm)];
};

const isNodeRequired = (targets: DeployTarget[], settings: DeploySettings): boolean =>
    !(settings.deploy.flatpak?.mode === "source" && targets.every((target) => target.name === FLATPAK_TARGET));

const archiveToolsFor = (settings: DeploySettings): DeployTool[] =>
    (settings.deploy.node?.source ?? "download") === "download" ? [TAR] : [];

const stripToolsFor = (settings: DeploySettings, arches: DeployArchName[]): DeployTool[] => {
    if (settings.deploy.node?.shouldStrip === false) {
        return [];
    }

    return arches.some(isHostArch) ? [STRIP] : [];
};

const runtimeToolsFor = (targets: DeployTarget[], settings: DeploySettings, arches: DeployArchName[]): DeployTool[] => {
    if (!isNodeRequired(targets, settings)) {
        return [];
    }

    return [...archiveToolsFor(settings), ...stripToolsFor(settings, arches)];
};

const crossBuildToolsFor = (arches: DeployArchName[]): DeployTool[] => (arches.every(isHostArch) ? [] : [TAR]);

const mutableCatalogTools = (project: CatalogProject): DeployTool[] => {
    if (project.catalogs.length === 0) {
        return [MSGCAT, MSGGREP, XGETTEXT];
    }

    return [MSGCAT, MSGFMT, MSGGREP, ...(requiresCatalogInitialization(project) ? [MSGINIT] : []), MSGMERGE, XGETTEXT];
};

const catalogTools = (project: CatalogProject | null, shouldSkipBuild: boolean): DeployTool[] => {
    if (project === null) {
        return [];
    }

    if (!shouldSkipBuild) {
        return mutableCatalogTools(project);
    }

    return project.catalogs.length === 0 ? [] : [MSGFMT];
};

const preflight = ({ plan, settings, shouldPrintManifests, shouldSkipBuild }: PreflightRequest): void => {
    const { targets, arches, project } = plan;

    if (isFlathubSubmission(settings, targets)) {
        assertStandaloneProject(settings);
    }

    const packagerTools = shouldPrintManifests
        ? []
        : [
              ...runtimeToolsFor(targets, settings, arches),
              ...targets.flatMap((target) => target.tools),
              ...packagingToolsFor(targets, settings),
          ];

    const required = [
        DESKTOP_FILE_VALIDATE,
        APPSTREAMCLI,
        ...crossBuildToolsFor(arches),
        ...catalogTools(project, shouldSkipBuild),
        ...sourceModeTools(targets, settings),
    ];

    const report = probeTools([...required, ...packagerTools]);
    assertTools(report);

    if (isNodeRequired(targets, settings)) {
        assertPortableRuntimeSource(settings);
    }

    warnMissingOptional(report);
    warnFlatpakPermissions(targets, settings);
};

const hostOnlyNames = (targets: DeployTarget[]): string[] =>
    targets.filter((target) => target.isHostOnly).map((target) => target.name);

const assertCrossBuild = (plan: DeployPlan): void => {
    const foreign = plan.arches.filter((arch) => !isHostArch(arch));

    if (foreign.length === 0) {
        return;
    }

    const hostOnly = hostOnlyNames(plan.targets);

    if (hostOnly.length > 0) {
        throw new Error(
            `Cannot build ${hostOnly.join(" and ")} for ${foreign.join(" and ")}: those targets package with ` +
                `tooling that only runs on ${hostArchName()}. Deploy them in a separate run without --arch.`,
        );
    }

    if ((plan.loaded.deploy.node?.source ?? "download") !== "download") {
        throw new Error(
            'Cannot deploy for another architecture with a `deploy.node.source` other than "download": ' +
                `a host or path runtime is always ${hostArchName()}.`,
        );
    }
};

const resolveTargetNames = (options: DeployOptions, deploy: DeployConfig): string[] => {
    if (options.targets !== undefined) {
        return parseTargetList(options.targets);
    }

    return deploy.targets ?? DEFAULT_TARGETS;
};

const resolveArchNames = (options: DeployOptions, deploy: DeployConfig): string[] => {
    if (options.arches !== undefined) {
        return parseArchList(options.arches);
    }

    return deploy.architectures ?? [hostArchName()];
};

const loadDeployConfig = async (options: DeployOptions): Promise<LoadedDeployConfig> => {
    const { config, configFile, root, translationDomain } = await loadConfig(options.cwd, {
        mode: BUILD_MODE,
        configFile: options.configFile,
    });

    if (config.deploy === undefined) {
        throw missingDeployError(config.applicationId, readPackageManifest(root));
    }

    return { config, configFile, root, translationDomain, deploy: config.deploy };
};

const settingsFor = (plan: DeployPlan, options: DeployOptions, arch: DeployArchName): Promise<DeploySettings> =>
    resolveDeploySettings({
        root: plan.loaded.root,
        config: plan.loaded.config,
        configFile: plan.loaded.configFile,
        translationDomain: plan.loaded.translationDomain,
        outDirOverride: options.outDir,
        arch,
    });

const planDeploy = async (options: DeployOptions): Promise<DeployPlan> => {
    const loaded = await loadDeployConfig(options);

    return {
        loaded,
        targets: targetsFor(resolveTargetNames(options, loaded.deploy)),
        arches: archesFor(resolveArchNames(options, loaded.deploy)),
        project: resolveCatalogProject(loaded.root, loaded.translationDomain),
    };
};

const synchronizeMetadataCatalogs = async (
    settings: DeploySettings,
    templates: StagedMetadata,
    project: CatalogProject | null,
): Promise<void> => {
    if (project === null) {
        return;
    }

    const sourceFiles = discoverSourceFilesIn(project.sourceDirs);
    using stagingDir = createStagingDirectory(project.root, "deploy-i18n-");
    const stagedTemplate = join(stagingDir.path, `${project.domain}.pot`);
    const template = join(project.poDir, `${project.domain}.pot`);

    await extractSourceCatalogTo(project, sourceFiles, stagedTemplate);
    extractMetadataMessages(templates, project, stagedTemplate);
    replaceCatalogTemplate(stagedTemplate, template);
    synchronizeCatalogs(project);
    compileCatalogs(project, join(settings.paths.dist, LOCALE_DIRNAME));
};

const buildApplication = async ({
    options,
    plan,
    settings,
    buildOutDir,
}: BuildApplicationRequest): Promise<StagedMetadata> => {
    const templates = renderMetadata(settings, plan.project);

    if (buildOutDir === null) {
        if (plan.project !== null) {
            compileCatalogs(plan.project, join(settings.paths.dist, LOCALE_DIRNAME));
        }

        return localizeMetadata(templates, plan.project);
    }

    info(`Building ${options.entry}`);
    using preparedOutput = prepareBuildOutDir(settings.paths.root, buildOutDir);

    await buildApp({
        entry: options.entry,
        configFile: options.configFile,
        vite: { root: options.cwd, build: { outDir: preparedOutput.path, emptyOutDir: false } },
    });

    preparedOutput.commit();
    await synchronizeMetadataCatalogs(settings, templates, plan.project);

    return localizeMetadata(templates, plan.project);
};

const buildArchPayload = async ({ options, plan, settings, metadata }: BuildPayloadRequest): Promise<DeployPayload> => {
    validateMetadata(settings, metadata, isFlathubSubmission(settings, plan.targets));
    const buildManifest = readBuildManifest(settings, { ...plan.loaded, entry: options.entry });

    const builtSettings: DeploySettings = {
        ...settings,
        paths: { ...settings.paths, schemaFiles: buildManifest.schemaFiles },
    };

    const shouldIncludeNode = isNodeRequired(plan.targets, builtSettings);
    const node = !shouldIncludeNode || options.shouldPrintManifests ? null : await resolveNodeRuntime(builtSettings);

    const addon = await resolveStagedAddon(builtSettings);
    const stage = stagePayload({ settings: builtSettings, node, addon, metadata });
    info(`Staged ${String(stage.length)} files into ${displayPath(builtSettings, builtSettings.paths.stage)}`);
    const notices = collectNotices({
        settings: builtSettings,
        node,
        packages: buildManifest.packages,
        shouldIncludeNode,
    });

    return {
        settings: builtSettings,
        node,
        stage,
        notices,
        overlays: stageOverlays(builtSettings, notices, metadata),
    };
};

const renderTargetManifests = async (
    targets: DeployTarget[],
    payload: DeployPayload,
): Promise<Map<DeployTarget, DeployManifest[]>> => {
    const rendered: Map<DeployTarget, DeployManifest[]> = new Map();

    for (const target of targets) {
        const manifests = await target.render(payload);

        for (const manifest of manifests) {
            writeManifest(manifest);
            info(`Wrote ${displayPath(payload.settings, manifest.path)}`);
        }

        rendered.set(target, manifests);
    }

    return rendered;
};

const packTargets = async (
    rendered: Map<DeployTarget, DeployManifest[]>,
    payload: DeployPayload,
): Promise<DeployArtifact[]> => {
    const artifacts: DeployArtifact[] = [];

    for (const [target, manifests] of rendered) {
        const built = await target.pack(payload, manifests);

        for (const artifact of built) {
            info(`Built ${displayPath(payload.settings, artifact.path)} (${megabytes(artifact.size)} MiB)`);
        }

        artifacts.push(...built);
    }

    return artifacts;
};

const announce = (settings: DeploySettings, plan: DeployPlan): void => {
    const names = plan.targets.map((target) => target.name).join(", ");
    const version = `${settings.versions.packageVersion}-${settings.versions.debRevision}`;
    const arches = plan.arches.join(", ");
    info(`Deploying ${settings.name} ${version} as ${settings.binaryName} (${arches}) to ${names}`);
};

const deployArch = async (request: ArchRunRequest): Promise<DeployArtifact[]> => {
    const { options, plan, arch, metadata } = request;
    const settings = await settingsFor(plan, options, arch);
    const payload = await buildArchPayload({ options, plan, settings, metadata });
    const rendered = await renderTargetManifests(plan.targets, payload);

    if (options.shouldPrintManifests) {
        const count = rendered.values().toArray().flat().length;
        info(`Wrote ${String(count)} manifests for ${arch}, 0 packages built`);

        return [];
    }

    return await packTargets(rendered, payload);
};

const regenerate = async (options: DeployOptions, plan: DeployPlan): Promise<DeployPlan> => {
    if (options.shouldSkipBuild) {
        return plan;
    }

    await ensureGenerated(options.cwd, {
        shouldAnnounce: true,
        mode: BUILD_MODE,
        configFile: options.configFile,
    });

    return await planDeploy(options);
};

const finish = (options: DeployOptions, settings: DeploySettings, artifacts: DeployArtifact[]): void => {
    if (options.shouldPrintManifests) {
        return;
    }

    const output = displayPath(settings, settings.paths.output);
    info(`Deploy complete: ${String(artifacts.length)} artifacts in ${output}`);
};

const runDeploy = async (options: DeployOptions): Promise<void> => {
    const planned = await planDeploy(options);
    assertCrossBuild(planned);
    const plannedSettings = await settingsFor(planned, options, planned.arches[0]);
    announce(plannedSettings, planned);

    preflight({
        plan: planned,
        settings: plannedSettings,
        shouldPrintManifests: options.shouldPrintManifests,
        shouldSkipBuild: options.shouldSkipBuild,
    });

    const plan = await regenerate(options, planned);
    const settings = await settingsFor(plan, options, plan.arches[0]);
    warnLibraryMinimums(plan.targets, settings);
    warnUncoveredLibraries(plan.targets, settings, "deb");
    warnUncoveredLibraries(plan.targets, settings, "rpm");
    warnUnwrittenMinimums(plan.targets, settings, "deb");
    warnUnwrittenMinimums(plan.targets, settings, "rpm");
    const buildOutDir = options.shouldSkipBuild
        ? null
        : resolveBuildOutDir(settings.paths.root, settings.paths.dist, settings.paths.outDir, isGtkxBuildDirectory);
    using preparedDeployOutput = prepareDeployOutDir(settings.paths.root, settings.paths.outDir);
    const metadata = await buildApplication({ options, plan, settings, buildOutDir });
    const artifacts: DeployArtifact[] = [];

    for (const arch of plan.arches) {
        artifacts.push(...(await deployArch({ options, plan, arch, metadata })));
    }

    preparedDeployOutput.commit();
    finish(options, settings, artifacts);
};

export { runDeploy };
