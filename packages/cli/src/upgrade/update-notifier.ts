import { info } from "@gtkx/utils";
import { closeSync, constants, fstatSync, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { gt } from "semver";
import { hasTTY, isCI } from "std-env";
import { stateRoot } from "../internal/state-root.js";
import { detectInstaller, readGtkxReleases, resolveTargetVersion } from "./package-manager.js";
import { findWorkspace } from "./workspace.js";
import packageManifest from "../../package.json" with { type: "json" };

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CHECK_STAMP = "update-check";

/**
 * Records a registry query for today, or returns `false` when one was made within the last day.
 */
const claimDailyCheck = (): boolean => {
    const directory = stateRoot();
    mkdirSync(directory, { recursive: true });
    const stamp = openSync(join(directory, CHECK_STAMP), constants.O_RDWR | constants.O_CREAT);

    try {
        const { mtimeMs, size } = fstatSync(stamp);

        if (size > 0 && Date.now() - mtimeMs < CHECK_INTERVAL_MS) {
            return false;
        }

        writeSync(stamp, "\n", 0);

        return true;
    } finally {
        closeSync(stamp);
    }
};

const findNewerRelease = async (root: string, signal: AbortSignal): Promise<string | null> => {
    if (isCI || !hasTTY || !claimDailyCheck()) {
        return null;
    }

    const installer = await detectInstaller(findWorkspace(root).root);
    const releases = await readGtkxReleases(installer, [], signal);
    const version = resolveTargetVersion(releases, undefined, packageManifest.version);

    return gt(version, packageManifest.version) ? version : null;
};

/**
 * Names the release `gtkx upgrade` would move the project at `root` to when it is newer than this CLI. The registry
 * is asked through the project's package manager at most once a day. Nothing is printed in CI, without an
 * interactive terminal, or when the query fails or `signal` aborts it first.
 */
const notifyNewerRelease = async (root: string, signal: AbortSignal): Promise<void> => {
    const version = await findNewerRelease(root, signal).catch(() => null);

    if (version !== null) {
        info(
            `GTKX ${version} is available (this project uses ${packageManifest.version}). ` +
                "Run `gtkx upgrade` to update.",
        );
    }
};

export { notifyNewerRelease };
