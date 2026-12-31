import { isGtkxPackage } from "@gtkx/utils";
import {
    assertCompleteRelease,
    type PackageReleases,
    readPublishedPackage,
    readReleases,
    type RegistryClient,
} from "create-gtkx";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { detectPackageManager, type PackageManager } from "nypm";
import { gt, lt, prerelease, rsort, valid } from "semver";
import { z } from "zod";
import type { Workspace } from "./workspace.js";
import { runLongCliTool } from "../internal/run-cli-tool.js";
import { findLibraryPins, pinLibraryPackages, staleYarnDescriptors } from "./library-pins.js";

type Installer = RegistryClient;
type SupportedName = Installer["name"];

const SUPPORTED_NAMES: readonly string[] = ["npm", "pnpm", "yarn"] satisfies SupportedName[];
const RELEASE_PACKAGE = "@gtkx/cli";
const PEER_FIELDS = ["peerDependencies", "peerDependenciesMeta"];
const NPM_LOCKFILE = "package-lock.json";
const NODE_MODULES_SEGMENT = "node_modules/";

const UNFROZEN_LOCKFILE_ARGS: Record<SupportedName, string[]> = {
    npm: [],
    pnpm: ["--no-frozen-lockfile"],
    yarn: ["--no-immutable"],
};

const PeersSchema = z.object({
    peerDependencies: z.record(z.string(), z.string()).default({}),
    peerDependenciesMeta: z.record(z.string(), z.object({ optional: z.boolean().optional() })).default({}),
});

const NpmLockfileSchema = z.looseObject({ packages: z.record(z.string(), z.unknown()).optional() });
const execFileAsync = promisify(execFile);

const isSupportedName = (name: string): name is SupportedName => SUPPORTED_NAMES.includes(name);

const yarnMajorVersion = async ({ majorVersion }: PackageManager, root: string): Promise<string | undefined> =>
    majorVersion ??
    (await execFileAsync("yarn", ["--version"], { cwd: root, encoding: "utf8" })).stdout.trim().split(".")[0];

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

    return {
        name,
        command: [name],
        root,
        isYarnClassic: name === "yarn" && (await yarnMajorVersion(detected, root)) === "1",
    };
};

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

const getDistTag = (version: string): string => {
    const identifier = prerelease(version)?.[0];

    if (identifier === undefined) {
        return "latest";
    }

    return typeof identifier === "string" ? identifier : "next";
};

const findTaggedRelease = (releases: PackageReleases[], tag: string): string | undefined =>
    rsort(releases.flatMap(({ distTags }) => distTags[tag] ?? []))[0];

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

const runInstaller = async ({ name, root }: Installer, args: string[]): Promise<void> => {
    await runLongCliTool({ tool: name, args, target: root, shouldStream: true, options: { cwd: root } });
};

const installWorkspace = async (installer: Installer): Promise<void> =>
    runInstaller(installer, ["install", ...(installer.isYarnClassic ? [] : UNFROZEN_LOCKFILE_ARGS[installer.name])]);

const upgradeWorkspace = async (installer: Installer, workspace: Workspace, version: string): Promise<void> => {
    if (installer.name === "npm") {
        releaseNpmLocks(installer.root);
    }

    const pins = findLibraryPins(workspace, installer);
    const unpin = pinLibraryPackages(pins, version);
    await installWorkspace(installer);

    if (pins.length > 0) {
        unpin();
        await installWorkspace(installer);
    }

    if (installer.isYarnClassic) {
        return;
    }

    for (const descriptor of installer.name === "yarn" ? staleYarnDescriptors(installer.root, version) : []) {
        await runInstaller(installer, ["set", "resolution", descriptor, `npm:${version}`]);
    }

    await runInstaller(installer, ["dedupe"]);
};

export {
    detectInstaller,
    installWorkspace,
    type Installer,
    readGtkxReleases,
    readUninstalledPeers,
    resolveTargetVersion,
    upgradeWorkspace,
};
