import type { ApplicationConfig } from "@gtkx/config";
import { mkdirSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { listIconFiles, resolveApplicationIcon } from "../internal/icon-path.js";
import { createRetainedStagingDir } from "../internal/staging-dir.js";
import { prependXdgDataDir } from "../internal/xdg-data-dirs.js";
import { storybookApplicationId } from "./entry.js";

/** Stages the application's icons under the explorer's application ID, by which a story's component looks them up. */
const prepareExplorerIconDir = (root: string, { applicationId, applicationIcon }: ApplicationConfig): void => {
    const source = resolveApplicationIcon(root, applicationId, applicationIcon);
    const shareDir = createRetainedStagingDir("icons").retain();

    for (const { absPath, rel } of listIconFiles(applicationId, source)) {
        const target = join(shareDir, "icons", rel.replace(applicationId, storybookApplicationId(applicationId)));
        mkdirSync(dirname(target), { recursive: true });
        symlinkSync(absPath, target, "file");
    }

    process.env.XDG_DATA_DIRS = prependXdgDataDir(shareDir, process.env.XDG_DATA_DIRS);
};

export { prepareExplorerIconDir };
