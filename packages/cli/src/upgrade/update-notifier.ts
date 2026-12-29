import { info } from "@gtkx/utils";
import { closeSync, constants, fstatSync, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { gt } from "semver";
import { hasTTY, isCI } from "std-env";
import packageManifest from "../../package.json" with { type: "json" };
import { stateRoot } from "../internal/state-root.js";
import { detectInstaller, readGtkxReleases, resolveTargetVersion } from "./package-manager.js";
import { findWorkspace } from "./workspace.js";

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CHECK_STAMP = "update-check";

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
