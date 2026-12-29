import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { DeploySettings } from "../types.js";
import { runLongCliTool } from "../../internal/run-cli-tool.js";
import { createRetainedStagingDir } from "../../internal/staging-dir.js";
import { memberWorkspaceRoot } from "../../upgrade/workspace.js";
import { gitRemoteUrl, runGit } from "../git.js";
import { optional } from "../nfpm/optional.js";
import { FLATPAK_NODE_GENERATOR, GENERATOR_PNPM_OPTION } from "../tools.js";
import { pnpmInstallCommand, type PnpmPin, pnpmStoreVersionFor, resolvePnpmPin } from "./flatpak-pnpm.js";
import { BERRY_INSTALL, isBerryLockfile, resolveYarnPin, type YarnPin } from "./flatpak-yarn.js";

type PackageManager = "npm" | "pnpm" | "yarn";
type VendoredManager = Exclude<PackageManager, "pnpm">;

type GitSource = {
    type: "git";
    url: string;
    tag?: string;
    commit?: string;
};

type GitRevision = {
    tag?: string;
    commit?: string;
};

const GENERATED_SOURCES = "generated-sources.json";
const COMMIT_PEEL = "^{commit}";
const FETCHABLE_URL = /^https?:\/\//;
const DEFAULT_NODE_EXTENSION = "org.freedesktop.Sdk.Extension.node26";
const NODE_EXTENSION_PREFIX = "org.freedesktop.Sdk.Extension.";
const SDK_EXTENSION_ROOT = "/usr/lib/sdk";

const LOCKFILE_BY_MANAGER: Record<PackageManager, string> = {
    npm: "package-lock.json",
    pnpm: "pnpm-lock.yaml",
    yarn: "yarn.lock",
};

const INSTALL_COMMAND: Record<VendoredManager, string> = {
    npm: "npm ci --offline",
    yarn: "yarn install --offline",
};

const assertStandaloneProject = (settings: DeploySettings): void => {
    const workspaceRoot = memberWorkspaceRoot(settings.paths.root);

    if (workspaceRoot === null) {
        return;
    }

    throw new Error(
        `Cannot build a source-mode Flatpak of ${settings.paths.root}: it is a member of the workspace at ` +
            `${workspaceRoot}, and a source-mode manifest installs dependencies from the lockfile and package ` +
            "manager in the project's own directory, so it needs a standalone project. Move the app into its own " +
            'repository, or drop `deploy.flatpak.mode: "source"` to package the local build as a prebuilt Flatpak.',
    );
};

const detectPackageManager = (settings: DeploySettings): PackageManager => {
    const configured = settings.deploy.flatpak?.packageManager;

    if (configured !== undefined) {
        return configured;
    }

    const found = (["pnpm", "yarn", "npm"] as const).find((manager) =>
        existsSync(join(settings.paths.root, LOCKFILE_BY_MANAGER[manager])),
    );

    if (found === undefined) {
        throw new Error(
            "Cannot build a Flathub-ready manifest without a lockfile: the sandbox installs dependencies offline. " +
                "Commit a package-lock.json, pnpm-lock.yaml, or yarn.lock, or set `deploy.flatpak.packageManager`.",
        );
    }

    return found;
};

const lockfileFor = (settings: DeploySettings, manager: PackageManager): string =>
    settings.deploy.flatpak?.lockfile ?? LOCKFILE_BY_MANAGER[manager];

const pnpmPinFor = (settings: DeploySettings, manager: PackageManager): PnpmPin | null =>
    manager === "pnpm" ? resolvePnpmPin(settings) : null;

const yarnPinFor = (settings: DeploySettings, manager: PackageManager): YarnPin | null =>
    manager === "yarn" && isBerryLockfile(resolve(settings.paths.root, lockfileFor(settings, manager)))
        ? resolveYarnPin(settings)
        : null;

const installCommandFor = (settings: DeploySettings, manager: PackageManager): string => {
    if (manager === "pnpm") {
        return pnpmInstallCommand(resolvePnpmPin(settings));
    }

    return yarnPinFor(settings, manager) === null ? INSTALL_COMMAND[manager] : BERRY_INSTALL;
};

const nodeExtensionFor = (settings: DeploySettings): string =>
    settings.deploy.flatpak?.nodeExtension ?? DEFAULT_NODE_EXTENSION;

const nodeExtensionPathFor = (settings: DeploySettings): string => {
    const extension = nodeExtensionFor(settings);

    if (!extension.startsWith(NODE_EXTENSION_PREFIX)) {
        throw new Error(
            `Cannot resolve where "${extension}" mounts: the sandbox installs Node SDK extensions under ` +
                `${SDK_EXTENSION_ROOT}, so \`deploy.flatpak.nodeExtension\` has to be an ${NODE_EXTENSION_PREFIX}* id.`,
        );
    }

    return `${SDK_EXTENSION_ROOT}/${extension.slice(NODE_EXTENSION_PREFIX.length)}`;
};

const resolveSourceUrl = (settings: DeploySettings): string => {
    const url = settings.deploy.flatpak?.source?.url ?? gitRemoteUrl(settings.paths.root);

    if (url === null) {
        throw new Error(
            "Cannot build a Flathub-ready manifest without a public source: Flathub builds from a fetchable " +
                "repository, not from your working tree. Set `deploy.flatpak.source.url`.",
        );
    }

    if (!FETCHABLE_URL.test(url)) {
        throw new Error(
            `Cannot build a Flathub-ready manifest from "${url}": Flathub's builders clone over HTTPS without ` +
                "credentials or access to your machine, so SSH remotes and local paths never resolve there. Set " +
                "`deploy.flatpak.source.url` to the repository's https:// URL.",
        );
    }

    return url;
};

const commitForTag = (root: string, tag: string): string => {
    const commit = runGit(root, ["rev-parse", `${tag}${COMMIT_PEEL}`]);

    if (commit === null) {
        throw new Error(
            `Cannot pin the Flathub source to "${tag}": Flathub builds a fixed tree, not a movable tag, and that ` +
                `tag does not resolve in ${root}. Create or fetch it, or set \`deploy.flatpak.source.commit\`.`,
        );
    }

    return commit;
};

const configuredRevision = (settings: DeploySettings): GitRevision | null => {
    const source = settings.deploy.flatpak?.source ?? {};

    if (source.commit !== undefined) {
        return { ...optional("tag", source.tag), commit: source.commit };
    }

    if (source.tag === undefined) {
        return null;
    }

    return { tag: source.tag, commit: commitForTag(settings.paths.root, source.tag) };
};

const workingTreeRevision = (settings: DeploySettings): GitRevision => {
    const root = settings.paths.root;

    return {
        ...optional("tag", runGit(root, ["describe", "--tags", "--exact-match"]) ?? undefined),
        ...optional("commit", runGit(root, ["rev-parse", "HEAD"]) ?? undefined),
    };
};

const resolveGitSource = (settings: DeploySettings): GitSource => ({
    type: "git",
    url: resolveSourceUrl(settings),
    ...(configuredRevision(settings) ?? workingTreeRevision(settings)),
});

const generatedSourcesPath = (settings: DeploySettings): string =>
    join(settings.paths.targets, "flatpak", GENERATED_SOURCES);

const isLocalCommit = (root: string, commit: string): boolean =>
    runGit(root, ["cat-file", "-e", `${commit}${COMMIT_PEEL}`]) !== null;

const stageCommittedLockfile = (settings: DeploySettings, source: string, staged: string): void => {
    const root = settings.paths.root;
    const lockfile = relative(root, source);
    const commit = resolveGitSource(settings).commit;

    if (commit === undefined || !isLocalCommit(root, commit)) {
        copyFileSync(source, staged);

        return;
    }

    const committed = runGit(root, ["show", `${commit}:./${lockfile}`]);

    if (committed === null) {
        throw new Error(
            `Cannot build a Flathub-ready manifest from commit ${commit}: ${lockfile} is not committed there, so ` +
                "the sandbox checks out a tree without the lockfile its offline install needs. Commit the lockfile " +
                "(check that .gitignore does not exclude it), then generate the manifest again.",
        );
    }

    writeFileSync(staged, `${committed}\n`);
};

const stageLockfile = (settings: DeploySettings, lockfile: string, dir: string): string => {
    const root = settings.paths.root;
    const source = resolve(root, lockfile);

    if (!existsSync(source)) {
        throw new Error(`Cannot vendor the offline sources: no ${lockfile} under ${root}`);
    }

    const manifest = join(dirname(source), "package.json");
    const staged = join(dir, basename(lockfile));
    copyFileSync(existsSync(manifest) ? manifest : join(root, "package.json"), join(dir, "package.json"));
    stageCommittedLockfile(settings, source, staged);

    return staged;
};

const storeVersionArgs = (pin: PnpmPin | null): string[] =>
    pin === null ? [] : [GENERATOR_PNPM_OPTION, pnpmStoreVersionFor(pin)];

const generateNodeSources = async (
    settings: DeploySettings,
    manager: PackageManager,
    pin: PnpmPin | null,
): Promise<void> => {
    const lockfile = lockfileFor(settings, manager);
    const output = generatedSourcesPath(settings);
    mkdirSync(dirname(output), { recursive: true });
    const staging = createRetainedStagingDir("lockfile");

    try {
        const staged = stageLockfile(settings, lockfile, staging.retain());

        await runLongCliTool({
            tool: FLATPAK_NODE_GENERATOR.command,
            args: [manager, staged, ...storeVersionArgs(pin), "-o", output],
            target: "the offline dependency sources",
            shouldStream: true,
        });
    } finally {
        staging.release();
    }
};

export {
    assertStandaloneProject,
    detectPackageManager,
    GENERATED_SOURCES,
    generateNodeSources,
    installCommandFor,
    nodeExtensionFor,
    nodeExtensionPathFor,
    type PackageManager,
    pnpmPinFor,
    resolveGitSource,
    yarnPinFor,
};
