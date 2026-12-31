import { errorMessage, info, tryResolveExecutable } from "@gtkx/utils";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import type { DeployArtifact, DeployManifest, DeployPayload, DeploySettings, DeployTarget } from "../types.js";
import { outputStagingDir } from "../../internal/output-directory.js";
import { runCliTool, runLongCliTool } from "../../internal/run-cli-tool.js";
import {
    APPSTREAMCLI,
    DESKTOP_FILE_VALIDATE,
    findFlatpakOrigin,
    findFlatpakRef,
    FLATPAK,
    FLATPAK_BUILDER,
} from "../tools.js";
import { stageGlitterModules } from "./flatpak-glitter.js";
import { branchFor, isSourceMode, renderFlatpakManifest, runtimeLabelFor } from "./flatpak-manifest.js";
import { resolveModules } from "./flatpak-modules.js";
import { warnMissingFromRuntime } from "./flatpak-runtime.js";
import { detectPackageManager, generateNodeSources, pnpmPinFor, yarnPinFor } from "./flatpak-sources.js";

type BuilderInvocation = {
    tool: string;
    prefix: string[];
};

const PREFIX = "/app";
const TARGET_DIR = "flatpak";
const STATE_DIR = "flatpak-builder";
const FLATHUB_REPO = "https://dl.flathub.org/repo/flathub.flatpakrepo";
const BUILDER_REF = "org.flatpak.Builder";
const GPG_COMMAND = "gpg";
const SIGNING_KEY_FILENAME = "signing-key.gpg";

const flatpakTarget: DeployTarget = {
    name: "flatpak",
    prefix: PREFIX,
    isHostOnly: true,
    areCategoriesRequired: true,
    tools: [FLATPAK, FLATPAK_BUILDER, DESKTOP_FILE_VALIDATE, APPSTREAMCLI],
    render: renderManifests,
    pack: packFlatpak,
};

const flatpakDir = (settings: DeploySettings): string => join(settings.paths.targets, TARGET_DIR);

const manifestPathFor = (settings: DeploySettings): string =>
    join(flatpakDir(settings), `${settings.applicationId}.yml`);

const resolveBuilder = (): BuilderInvocation => {
    if (tryResolveExecutable(FLATPAK_BUILDER.command) !== undefined) {
        return { tool: FLATPAK_BUILDER.command, prefix: [] };
    }

    return { tool: FLATPAK.command, prefix: ["run", BUILDER_REF] };
};

async function renderManifests(payload: DeployPayload): Promise<DeployManifest[]> {
    const settings = payload.settings;

    if (isSourceMode(settings)) {
        const manager = detectPackageManager(settings);
        const pnpmPin = pnpmPinFor(settings, manager);
        yarnPinFor(settings, manager);
        await generateNodeSources(settings, manager, pnpmPin);
        await stageGlitterModules(settings, flatpakDir(settings));
    }

    warnMissingFromRuntime(payload);
    const modules = resolveModules(settings, flatpakDir(settings));

    return [
        {
            path: manifestPathFor(settings),
            contents: stringify(await renderFlatpakManifest(payload, modules), { lineWidth: 0 }),
        },
    ];
}

const signingArgsFor = (settings: DeploySettings): string[] => {
    const signing = settings.deploy.signing?.flatpak;

    if (signing === undefined) {
        return [];
    }

    return [
        `--gpg-sign=${signing.gpgKeyId}`,
        ...(signing.gpgHomeDir === undefined ? [] : [`--gpg-homedir=${signing.gpgHomeDir}`]),
    ];
};

const builderArgsFor = (settings: DeploySettings, dir: string): string[] => [
    "--force-clean",
    "--delete-build-dirs",
    "--rebuild-on-sdk-change",
    "--user",
    "--install-deps-from=flathub",
    `--default-branch=${branchFor(settings)}`,
    ...(settings.deploy.flatpak?.shouldUseRofilesFuse === false ? ["--disable-rofiles-fuse"] : []),
    `--state-dir=${join(outputStagingDir(settings.paths.root), STATE_DIR)}`,
    `--repo=${join(dir, "repo")}`,
    ...signingArgsFor(settings),
    join(dir, "build"),
    manifestPathFor(settings),
];

const buildFlatpak = async (settings: DeploySettings): Promise<void> => {
    const dir = flatpakDir(settings);
    const builder = resolveBuilder();
    info("flatpak: running flatpak-builder, this can take several minutes");

    try {
        await runLongCliTool({
            tool: builder.tool,
            args: [...builder.prefix, ...builderArgsFor(settings, dir)],
            target: "the flatpak",
            shouldStream: true,
        });
    } catch (error) {
        throw new Error(
            `${errorMessage(error)}\n\nIf it stopped at "Failure spawning rofiles-fuse", the build is running ` +
                "somewhere FUSE is unavailable, such as a container. Set `deploy.flatpak.shouldUseRofilesFuse: false` " +
                "to build without it.",
            { cause: error },
        );
    }
};

const exportSigningKey = (settings: DeploySettings): string | null => {
    const signing = settings.deploy.signing?.flatpak;

    if (signing === undefined) {
        return null;
    }

    const path = join(flatpakDir(settings), SIGNING_KEY_FILENAME);

    runCliTool({
        tool: GPG_COMMAND,
        args: [
            ...(signing.gpgHomeDir === undefined ? [] : ["--homedir", signing.gpgHomeDir]),
            "--batch",
            "--yes",
            "--output",
            path,
            "--export",
            signing.gpgKeyId,
        ],
        target: "the flatpak bundle's signing key",
    });

    if (!existsSync(path)) {
        throw new Error(`gpg exported no public key for ${signing.gpgKeyId}, so the flatpak bundle cannot be verified`);
    }

    return path;
};

const bundleArgsFor = (settings: DeploySettings, target: string): string[] => {
    const signingKey = exportSigningKey(settings);
    const runtimeRepo = settings.deploy.flatpak?.runtimeRepo ?? FLATHUB_REPO;

    return [
        "build-bundle",
        join(flatpakDir(settings), "repo"),
        target,
        settings.applicationId,
        branchFor(settings),
        `--arch=${settings.arch.flatpak}`,
        `--runtime-repo=${runtimeRepo}`,
        ...(signingKey === null ? [] : [`--gpg-keys=${signingKey}`]),
    ];
};

const bundleFlatpak = async (settings: DeploySettings): Promise<DeployArtifact> => {
    const output = settings.paths.output;
    mkdirSync(output, { recursive: true });
    const version = settings.versions.packageVersion;
    const target = join(output, `${settings.applicationId}-${version}-${settings.arch.flatpak}.flatpak`);

    await runLongCliTool({
        tool: FLATPAK.command,
        args: bundleArgsFor(settings, target),
        target: "the flatpak bundle",
    });

    if (!existsSync(target)) {
        throw new Error(`flatpak build-bundle reported success but wrote no bundle at ${target}`);
    }

    return { path: target, size: statSync(target).size };
};

const installFlatpak = async (settings: DeploySettings): Promise<void> => {
    const repository = join(flatpakDir(settings), "repo");
    const ref = `app/${settings.applicationId}/${settings.arch.flatpak}/${branchFor(settings)}`;
    const isUpdate = decodeURIComponent(findFlatpakOrigin(ref) ?? "") === `file://${repository}`;

    await runLongCliTool({
        tool: FLATPAK.command,
        args: [...(isUpdate ? ["update"] : ["install", "--reinstall", repository]), "--user", "--noninteractive", ref],
        target: "the flatpak",
        shouldStream: true,
    });
};

async function packFlatpak(payload: DeployPayload): Promise<DeployArtifact[]> {
    const settings = payload.settings;
    const wasRuntimeInstalled = findFlatpakRef(runtimeLabelFor(settings)) !== null;
    await buildFlatpak(settings);

    if (!wasRuntimeInstalled) {
        warnMissingFromRuntime(payload);
    }

    if (settings.deploy.flatpak?.shouldInstall === true) {
        await installFlatpak(settings);
    }

    return settings.deploy.flatpak?.shouldEmitBundle === false ? [] : [await bundleFlatpak(settings)];
}

export { flatpakTarget };
