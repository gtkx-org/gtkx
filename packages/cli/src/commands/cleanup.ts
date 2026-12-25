import { info } from "@gtkx/utils";
import { findStaleHeadlessDisplays, reapStaleHeadlessDisplays } from "@gtkx/vitest/headless";
import { defineCommand } from "citty";
import { findCompileCaches, reapCompileCaches } from "../internal/compile-cache-store.js";

const DISPLAY_LABEL = "stale headless runtime directories";
const COMPILE_CACHE_LABEL = "compile cache directories";

const report = (paths: string[]): void => {
    for (const path of paths) {
        info(`cleanup: ${path}`);
    }
};

const cleanup = defineCommand({
    meta: {
        name: "cleanup",
        description: "Remove stale GTKX headless runtime directories and the compile cache",
    },
    args: {
        "dry-run": {
            type: "boolean",
            description: "List the directories without removing them",
        },
        cwd: {
            type: "string",
            description: "Ignored: the directories belong to your user account, not a project",
        },
    },
    run({ args }) {
        const displays = findStaleHeadlessDisplays();
        const compileCaches = findCompileCaches();
        report(displays.map((candidate) => candidate.runtimeDir));
        report(compileCaches);

        if (args["dry-run"] === true) {
            info(`cleanup: found ${String(displays.length)} ${DISPLAY_LABEL}`);
            info(`cleanup: found ${String(compileCaches.length)} ${COMPILE_CACHE_LABEL}`);

            return;
        }

        const removedDisplays = reapStaleHeadlessDisplays(displays);
        const removedCaches = reapCompileCaches(compileCaches);
        info(`cleanup: removed ${String(removedDisplays.length)} ${DISPLAY_LABEL}`);
        info(`cleanup: removed ${String(removedCaches.length)} ${COMPILE_CACHE_LABEL}`);
    },
});

export { cleanup };
