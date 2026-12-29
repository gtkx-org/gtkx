import { resolveGlitterArgs } from "@gtkx/config/internal";
import { once } from "@gtkx/utils";
import { reapStaleHeadlessDisplaysAtStartup } from "@gtkx/vitest/headless";
import { defineCommand } from "citty";
import { resolveConfigWatch } from "../codegen/run-codegen.js";
import { startHeadlessDevDisplay } from "../dev/headless.js";
import { type DevWatch, runDevSupervisor } from "../dev/supervisor.js";
import { splitApplicationArgs } from "../internal/application-args.js";
import { configArg, entryArg } from "../internal/entry-arg.js";
import { prepareProject } from "../internal/prepare-project.js";
import { notifyNewerRelease } from "../upgrade/update-notifier.js";

const DEV_MODE = "development";

const createDevCommand = (options: { signal?: AbortSignal; applicationArgs?: string[] } = {}) =>
    defineCommand({
        meta: {
            name: "dev",
            description: "Start development server with HMR; arguments after -- go to the application",
        },
        args: {
            ...entryArg,
            ...configArg,
            headless: {
                type: "boolean",
                description: "Run on an isolated headless Wayland display",
            },
            size: {
                type: "string",
                description: "Headless display size as WIDTHxHEIGHT; requires --headless (default: 1024x768)",
            },
            devtools: {
                type: "boolean",
                description:
                    "Connect the application to the standalone React DevTools, on the port in REACT_DEVTOOLS_PORT " +
                    "(default: 8097)",
            },
        },
        async run({ args, rawArgs }) {
            reapStaleHeadlessDisplaysAtStartup();

            if (args.size !== undefined && !args.headless) {
                throw new Error("--size requires --headless");
            }

            const {
                cwd,
                entry: entryPath,
                config,
                configFile,
                configDependencies,
            } = await prepareProject(args, DEV_MODE, {
                name: "dev",
                forwardsApplicationArgs: true,
            });

            const watch: DevWatch | undefined = await resolveConfigWatch(
                cwd,
                { mode: DEV_MODE, configFile },
                configDependencies,
            );

            const execArgv = await resolveGlitterArgs(config, cwd);
            const applicationArgs = options.applicationArgs ?? splitApplicationArgs(rawArgs).applicationArgs;
            const headless = args.headless ? await startHeadlessDevDisplay(args.size) : undefined;
            const releaseCheck = new AbortController();

            try {
                return await runDevSupervisor({
                    entryPath,
                    cwd,
                    configFile,
                    execArgv,
                    deployOutDir: config.deploy?.outDir,
                    args: applicationArgs,
                    mcpSocketPath: headless?.mcpSocketPath,
                    headless: args.headless,
                    devtools: args.devtools,
                    watch,
                    onStarted:
                        config.updateNotifier === false
                            ? undefined
                            : once(() => void notifyNewerRelease(cwd, releaseCheck.signal)),
                    ...(options.signal === undefined ? {} : { signal: options.signal }),
                });
            } finally {
                releaseCheck.abort();
                headless?.stop();
            }
        },
    });

export { createDevCommand };
