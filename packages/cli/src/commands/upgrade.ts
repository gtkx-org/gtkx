import { info } from "@gtkx/utils";
import { defineCommand } from "citty";
import { writeReleaseAgeExemptions } from "create-gtkx";
import { relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { satisfies } from "semver";
import { cwdArg, resolveCwd } from "../internal/entry-arg.js";
import {
    dedupeWorkspace,
    detectInstaller,
    type Installer,
    installLockedWorkspace,
    installWorkspace,
    readGtkxReleases,
    readUninstalledPeers,
    resolveTargetVersion,
} from "../upgrade/package-manager.js";
import { findPackagesWithoutGlitter } from "../upgrade/glitter.js";
import { snapshotUpgradeFiles } from "../upgrade/snapshot.js";
import { planUpgrade, upgradedPackages, type UpgradePlan } from "../upgrade/specs.js";
import { installedGtkxPackages, listedGtkxPackages } from "../upgrade/version-skew.js";
import { findWorkspace, type Workspace } from "../upgrade/workspace.js";
import packageManifest from "../../package.json" with { type: "json" };

const report = (root: string, plan: UpgradePlan): void => {
    for (const change of plan.changes) {
        const place = `${relative(root, change.file)} ${change.location}`;
        info(
            "from" in change
                ? `upgrade: ${place} ${change.name} ${change.from} -> ${change.to}`
                : `upgrade: ${place} adds ${change.name} ${change.to}, ${change.reason}`,
        );
    }

    for (const kept of plan.kept) {
        info(`upgrade: ${relative(root, kept.file)} keeps ${kept.name} at ${kept.spec}`);
    }
};

/**
 * Exempts GTKX's packages from the release-age gate in the workspace root's package manager settings, so a
 * release published within the gate installs. Yarn 1 has no such gate.
 */
const exemptFromReleaseAgeGate = (installer: Installer): void => {
    const changed = installer.isYarnClassic ? [] : writeReleaseAgeExemptions(installer.root, installer.name);

    for (const file of changed) {
        info(`upgrade: ${relative(installer.root, file)} exempts @gtkx/* and create-gtkx from the release-age gate`);
    }
};

/**
 * Refuses an upgrade whose outcome is known before any file changes: a release older than a GTKX package
 * the workspace lists, or a peer range the plan cannot move that excludes the release.
 */
const assertUpgradable = (workspace: Workspace, plan: UpgradePlan, version: string): void => {
    const newer = workspace.members
        .flatMap(listedGtkxPackages)
        .find((installed) => satisfies(installed.version, `>${version}`, { includePrerelease: true }));

    if (newer !== undefined) {
        throw new Error(
            `GTKX ${version} is older than the installed ${newer.name} ${newer.version}, and gtkx upgrade does not ` +
                "move a project to an older release. To go back, restore package.json and the lockfile from version " +
                "control.",
        );
    }

    if (plan.excludingPeers.length > 0) {
        const peers = plan.excludingPeers.map(
            ({ file, name, spec }) => `${relative(workspace.root, file)} ${name} ${spec}`,
        );

        throw new Error(
            `These GTKX peer dependency ranges do not accept ${version}: ${peers.join(", ")}. ` +
                `Change them to accept ${version}.`,
        );
    }
};

const assertInstalledVersion = (workspace: Workspace, version: string): void => {
    const stale = [
        ...new Set(
            workspace.members
                .flatMap(installedGtkxPackages)
                .filter((installed) => installed.version !== version)
                .map((installed) => `${installed.name} ${installed.version}`),
        ),
    ].sort();

    if (stale.length > 0) {
        throw new Error(
            `The upgrade did not move every GTKX package to ${version}: ${stale.join(", ")}. A spec gtkx upgrade ` +
                "does not rewrite selects them, such as overrides, resolutions, a dist-tag or a dependency of " +
                `another package. Set it to ${version}, or list the package in package.json at ${version}, and ` +
                "upgrade again.",
        );
    }
};

/**
 * Writes the plan and installs it. When that fails, or leaves a GTKX package on another version, puts back the files
 * that changed and, if the install replaced GTKX packages, the ones those files select.
 */
const applyOrRestore = async (
    workspace: Workspace,
    installer: Installer,
    plan: UpgradePlan,
    version: string,
): Promise<void> => {
    const snapshot = snapshotUpgradeFiles(workspace);
    const installed = workspace.members.map(installedGtkxPackages);

    try {
        plan.write();
        exemptFromReleaseAgeGate(installer);
        info(`upgrade: installing with ${installer.name}`);
        await installWorkspace(installer);
        await dedupeWorkspace(installer);
        assertInstalledVersion(workspace, version);
    } catch (error) {
        const restored = snapshot.restore().map((file) => relative(installer.root, file));

        if (restored.length > 0) {
            info(`upgrade: restored ${restored.join(", ")}`);
        }

        if (!isDeepStrictEqual(workspace.members.map(installedGtkxPackages), installed)) {
            info("upgrade: installing the previous GTKX packages again");
            await installLockedWorkspace(installer).catch((cause: unknown) => {
                throw new SuppressedError(cause, error);
            });
        }

        throw error;
    }
};

const upgrade = defineCommand({
    meta: {
        name: "upgrade",
        description: "Move every GTKX package in the project or its workspace to one version and install it",
    },
    args: {
        version: {
            type: "positional",
            description:
                "Version or dist-tag to move to, no older than the installed release (default: the newest " +
                "release on the project's dist-tag; on a prerelease, the stable release once it is newer than " +
                "the newest prerelease on that dist-tag)",
            required: false,
        },
        ...cwdArg,
    },
    async run({ args }) {
        const workspace = findWorkspace(resolveCwd(args));
        const installer = await detectInstaller(workspace.root);
        const names = upgradedPackages(workspace, installer);
        const releases = await readGtkxReleases(installer, names);
        const version = resolveTargetVersion(releases, args.version, packageManifest.version);
        const publishedVersions = releases.flatMap(({ versions }) => versions);
        const peers = await readUninstalledPeers(installer, names, version);
        const withoutGlitter = await findPackagesWithoutGlitter(workspace);
        const plan = planUpgrade(workspace, installer, { version, publishedVersions, peers, withoutGlitter });
        assertUpgradable(workspace, plan, version);
        info(`upgrade: moving GTKX packages to ${version}`);
        report(workspace.root, plan);
        await applyOrRestore(workspace, installer, plan, version);
        info(`upgrade: GTKX packages are on ${version}`);
    },
});

export { upgrade };
