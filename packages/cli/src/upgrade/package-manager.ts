import {
    assertCompleteRelease,
    type PackageReleases,
    readPublishedPackage,
    readReleases,
    type RegistryClient,
} from "create-gtkx";
import { dedupeDependencies, detectPackageManager, installDependencies, type PackageManager } from "nypm";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { gt, lt, prerelease, rsort, valid } from "semver";
import { z } from "zod";
import { isGtkxPackage } from "./manifest.js";

type SupportedName = RegistryClient["name"];

type Installer = RegistryClient & { packageManager: PackageManager };

const SUPPORTED_NAMES: readonly string[] = ["npm", "pnpm", "yarn"] satisfies SupportedName[];
const RELEASE_PACKAGE = "@gtkx/cli";
const PEER_FIELDS = ["peerDependencies", "peerDependenciesMeta"];
const NPM_LOCKFILE = "package-lock.json";
const NODE_MODULES_SEGMENT = "node_modules/";

const PeersSchema = z.object({
    peerDependencies: z.record(z.string(), z.string()).default({}),
    peerDependenciesMeta: z.record(z.string(), z.object({ optional: z.boolean().optional() })).default({}),
});

const NpmLockfileSchema = z.looseObject({ packages: z.record(z.string(), z.unknown()).optional() });

const execFileAsync = promisify(execFile);

const isSupportedName = (name: string): name is SupportedName => SUPPORTED_NAMES.includes(name);

const majorVersion = async (packageManager: PackageManager, root: string): Promise<string | undefined> =>
    packageManager.majorVersion ??
    (packageManager.name === "yarn"
        ? (await execFileAsync("yarn", ["--version"], { cwd: root, encoding: "utf8" })).stdout.trim().split(".")[0]
        : undefined);

/**
 * Detects the package manager that installs the workspace at `root` from its `packageManager` field or lockfile.
 */
const detectInstaller = async (root: string): Promise<Installer> => {
    const detected = await detectPackageManager(root, { ignoreArgv: true });

    if (detected === undefined) {
        throw new Error(
            `Cannot tell which package manager installs ${root}: it has no lockfile or packageManager field.`,
        );
    }

    const { name } = detected;

    if (!isSupportedName(name)) {
        throw new Error(`gtkx upgrade supports npm, pnpm and Yarn, not ${name}.`);
    }

    const major = await majorVersion(detected, root);

    return {
        name,
        command: [name],
        root,
        packageManager: { ...detected, ...(major !== undefined && { majorVersion: major }) },
        isYarnClassic: name === "yarn" && major === "1",
    };
};

/**
 * Reads the releases of the GTKX packages in `names`, and of the CLI, whose releases a project follows, from the
 * registry. Aborting `signal` stops the queries.
 */
const readGtkxReleases = async (
    installer: Installer,
    names: string[],
    signal?: AbortSignal,
): Promise<PackageReleases[]> => readReleases(installer, [...new Set([RELEASE_PACKAGE, ...names])], signal);

const readRequiredPeers = async (installer: Installer, spec: string): Promise<Record<string, string>> => {
    const { peerDependencies, peerDependenciesMeta } = PeersSchema.parse(
        await readPublishedPackage(installer, spec, PEER_FIELDS),
    );

    return Object.fromEntries(
        Object.entries(peerDependencies).filter(([name]) => peerDependenciesMeta[name]?.optional !== true),
    );
};

/**
 * Reads the peer dependencies that the project must list itself for `version` of the GTKX packages in `names`, and of
 * the GTKX packages those require in turn, keyed by the package that requires them. npm and pnpm install peers on
 * their own, so only Yarn has any.
 */
const readUninstalledPeers = async (
    installer: Installer,
    names: string[],
    version: string,
): Promise<Map<string, Record<string, string>>> => {
    const peers: Map<string, Record<string, string>> = new Map();
    let pending = installer.name === "yarn" ? names : [];

    while (pending.length > 0) {
        const required = await Promise.all(
            pending.map(async (name) => [name, await readRequiredPeers(installer, `${name}@${version}`)] as const),
        );

        for (const [name, ranges] of required) {
            peers.set(name, ranges);
        }

        pending = [...new Set(required.flatMap(([, ranges]) => Object.keys(ranges)))].filter(
            (name) => isGtkxPackage(name) && !peers.has(name),
        );
    }

    return peers;
};

/**
 * The npm dist-tag a GTKX release is published under: its prerelease identifier, such as `beta`, or `latest`.
 */
const getDistTag = (version: string): string => {
    const identifier = prerelease(version)?.[0];

    if (identifier === undefined) {
        return "latest";
    }

    return typeof identifier === "string" ? identifier : "next";
};

/**
 * The newest release that the dist-tag names for any of the packages, which move to it one at a time while it is
 * being published.
 */
const findTaggedRelease = (releases: PackageReleases[], tag: string): string | undefined =>
    rsort(releases.flatMap(({ distTags }) => distTags[tag] ?? []))[0];

/**
 * The newest release a project on `currentVersion` follows: the newest on its own dist-tag, or the `latest`
 * release once that one is newer, so that a prerelease moves on to the stable release superseding it.
 */
const newestFollowedRelease = (releases: PackageReleases[], currentVersion: string): string => {
    const tag = getDistTag(currentVersion);
    const newest = findTaggedRelease(releases, tag);
    const stable = findTaggedRelease(releases, "latest");

    if (stable !== undefined && gt(stable, currentVersion) && (newest === undefined || gt(stable, newest))) {
        return stable;
    }

    if (newest === undefined) {
        throw new Error(`The registry has no ${tag} release of GTKX. Pass the version to upgrade to.`);
    }

    if (lt(newest, currentVersion)) {
        throw new Error(
            `GTKX ${currentVersion} is newer than the newest ${tag} release, ${newest}. Pass the version to upgrade to.`,
        );
    }

    return newest;
};

const requestedRelease = (releases: PackageReleases[], requested: string): string => {
    if (valid(requested) !== null && releases.some(({ versions }) => versions.includes(requested))) {
        return requested;
    }

    const tagged = findTaggedRelease(releases, requested);

    if (tagged === undefined) {
        throw new Error(`GTKX has no release or dist-tag ${requested}.`);
    }

    return tagged;
};

/**
 * Resolves the release an upgrade moves to: `requested` when it names a published version or a dist-tag,
 * otherwise the newest release that `currentVersion` follows. Throws when the registry lacks that release of one of
 * the packages.
 */
const resolveTargetVersion = (
    releases: PackageReleases[],
    requested: string | undefined,
    currentVersion: string,
): string => {
    const version =
        requested === undefined
            ? newestFollowedRelease(releases, currentVersion)
            : requestedRelease(releases, requested);
    assertCompleteRelease(releases, version);

    return version;
};

const isGtkxLockEntry = (path: string): boolean =>
    path.includes(NODE_MODULES_SEGMENT) &&
    isGtkxPackage(path.slice(path.lastIndexOf(NODE_MODULES_SEGMENT) + NODE_MODULES_SEGMENT.length));

/**
 * Drops the GTKX packages from npm's lockfile so that npm resolves them afresh and keeps every other locked
 * dependency. GTKX packages depend on the exact release of each other, so npm would otherwise fail with
 * ERESOLVE, checking the new releases against the locked ones.
 */
const releaseNpmLocks = (root: string): void => {
    const file = join(root, NPM_LOCKFILE);

    if (!existsSync(file)) {
        return;
    }

    const lockfile = NpmLockfileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    const packages = lockfile.packages ?? {};

    for (const path of Object.keys(packages).filter(isGtkxLockEntry)) {
        delete packages[path];
    }

    writeFileSync(file, `${JSON.stringify(lockfile, null, 2)}\n`);
};

const commandOptions = (installer: Installer) => ({
    cwd: installer.root,
    packageManager: installer.packageManager,
    corepack: false,
});

/**
 * Installs the versions that the workspace's lockfile selects.
 */
const installLockedWorkspace = async (installer: Installer): Promise<void> => {
    await installDependencies(commandOptions(installer));
};

/**
 * Installs the workspace with its package manager after its GTKX versions changed.
 */
const installWorkspace = async (installer: Installer): Promise<void> => {
    if (installer.name === "npm") {
        releaseNpmLocks(installer.root);
    }

    await installLockedWorkspace(installer);
};

/**
 * Deduplicates the installed workspace where the package manager has a separate step for it; Yarn 1
 * deduplicates during install.
 */
const dedupeWorkspace = async (installer: Installer): Promise<void> => {
    if (!installer.isYarnClassic) {
        await dedupeDependencies(commandOptions(installer));
    }
};

export {
    dedupeWorkspace,
    detectInstaller,
    installLockedWorkspace,
    installWorkspace,
    type Installer,
    readGtkxReleases,
    readUninstalledPeers,
    resolveTargetVersion,
};
