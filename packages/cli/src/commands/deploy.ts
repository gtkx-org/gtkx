import { defineCommand } from "citty";
import { DEFAULT_TARGETS, KNOWN_NAMES } from "../deploy/registry.js";
import { runDeploy } from "../deploy/run-deploy.js";
import { KNOWN_ARCH_NAMES } from "../deploy/settings/arch.js";
import { configArg, entryArg } from "../internal/entry-arg.js";
import { getListOption } from "../internal/list-option.js";
import { resolveProject } from "../internal/prepare-project.js";

const DEPLOY_MODE = "production";

const deploy = defineCommand({
    meta: {
        name: "deploy",
        description: "Package the application for distribution",
    },
    args: {
        ...entryArg,
        ...configArg,
        target: {
            type: "string",
            description:
                `Package formats to build, comma-separated or one per --target (${KNOWN_NAMES}; default: ` +
                `deploy.targets, otherwise ${DEFAULT_TARGETS.join(", ")})`,
        },
        arch: {
            type: "string",
            description:
                `Architectures to build, comma-separated or one per --arch (${KNOWN_ARCH_NAMES}; default: ` +
                "deploy.architectures, otherwise the host)",
        },
        out: {
            type: "string",
            description:
                "Output directory relative to the project root (default: deploy.outDir, otherwise build). Each " +
                "deployment replaces it",
        },
        "print-manifests": {
            type: "boolean",
            description:
                "Write the generated manifests and metadata, validate the desktop entry and AppStream metadata, then " +
                "stop without packaging",
        },
        "skip-build": {
            type: "boolean",
            description:
                "Package what is already in dist/ instead of rebuilding, for example after a change to the deploy " +
                "block alone; rejects a bundle built from another configuration or entry",
        },
    },
    async run({ args, rawArgs }) {
        const { cwd, entry, configFile } = await resolveProject(args, DEPLOY_MODE, {
            name: "deploy",
            forwardsApplicationArgs: false,
        });

        await runDeploy({
            entry,
            cwd,
            configFile,
            targets: getListOption(rawArgs, "target"),
            arches: getListOption(rawArgs, "arch"),
            outDir: args.out,
            shouldPrintManifests: args["print-manifests"] === true,
            shouldSkipBuild: args["skip-build"] === true,
        });
    },
});

export { deploy };
