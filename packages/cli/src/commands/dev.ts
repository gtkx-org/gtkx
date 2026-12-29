import { resolveGlitterArgs } from "@gtkx/config/internal";
import { once } from "@gtkx/utils";
import { reapStaleHeadlessDisplaysAtStartup } from "@gtkx/vitest/headless";
import { type ArgsDef, defineCommand, type ParsedArgs } from "citty";
import { resolveConfigWatch } from "../codegen/run-codegen.js";
import { assertHeadlessArgs, headlessArgs, startHeadlessDevDisplay } from "../dev/headless.js";
import { type DevWatch, runDevSupervisor } from "../dev/supervisor.js";
import { splitApplicationArgs } from "../internal/application-args.js";
import { configArg, entryArg } from "../internal/entry-arg.js";
import { prepareProject } from "../internal/prepare-project.js";
import { notifyNewerRelease } from "../upgrade/update-notifier.js";

type DevOptions = { signal?: AbortSignal; applicationArgs?: string[] };

const DEV_MODE = "development";

const devArgs = {
    ...entryArg,
    ...configArg,
    ...headlessArgs,
    devtools: {
        type: "boolean",
        description:
            "Connect the application to the standalone React DevTools, on the port in REACT_DEVTOOLS_PORT " +
            "(default: 8097)",
    },
} satisfies ArgsDef;

const runDev = async (args: ParsedArgs<typeof devArgs>, { signal, applicationArgs }: DevOptions): Promise<number> => {
    reapStaleHeadlessDisplaysAtStartup();
    assertHeadlessArgs(args);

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
            ...(signal === undefined ? {} : { signal }),
        });
    } finally {
        releaseCheck.abort();
        headless?.stop();
    }
};

const createDevCommand = (options: DevOptions = {}) =>
    defineCommand({
        meta: {
            name: "dev",
            description: "Start development server with HMR; arguments after -- go to the application",
        },
        args: devArgs,
        run: ({ args, rawArgs }) =>
            runDev(args, {
                ...options,
                applicationArgs: options.applicationArgs ?? splitApplicationArgs(rawArgs).applicationArgs,
            }),
    });

export { createDevCommand };
