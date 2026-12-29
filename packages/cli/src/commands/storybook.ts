import { LIBRARY_APPLICATION_ID, resolveGlitterArgs } from "@gtkx/config/internal";
import { warn } from "@gtkx/utils";
import { reapStaleHeadlessDisplaysAtStartup } from "@gtkx/vitest/headless";
import { type ArgsDef, defineCommand, type ParsedArgs } from "citty";
import { relative } from "node:path";
import { ensureGeneratedIn, resolveConfigWatch } from "../codegen/run-codegen.js";
import { resolveCodegenContext } from "../codegen/store-resolver.js";
import { assertHeadlessArgs, headlessArgs, startHeadlessDevDisplay } from "../dev/headless.js";
import { runDevSupervisor } from "../dev/supervisor.js";
import { splitApplicationArgs } from "../internal/application-args.js";
import { configArg, cwdArg, resolveCwd } from "../internal/entry-arg.js";
import { prepareStorybookFiles } from "../storybook/config.js";
import { assertStorybookInstalled, createStorybookEntry } from "../storybook/entry.js";

type StorybookOptions = { signal?: AbortSignal; applicationArgs?: string[] };

const DEV_MODE = "development";

const storybookArgs = {
    ...cwdArg,
    ...configArg,
    "storybook-config": {
        type: "string",
        description: "Project-relative story configuration (default: .storybook/main.*)",
    },
    ...headlessArgs,
} satisfies ArgsDef;

const runStorybook = async (
    args: ParsedArgs<typeof storybookArgs>,
    { signal, applicationArgs }: StorybookOptions,
): Promise<number> => {
    reapStaleHeadlessDisplaysAtStartup();
    assertHeadlessArgs(args);
    const cwd = resolveCwd(args);
    assertStorybookInstalled(cwd);
    const { skippedMdx } = await prepareStorybookFiles(cwd, args["storybook-config"]);

    if (skippedMdx.length > 0) {
        warn(
            `Skipped MDX files, which the Storybook explorer does not support: ${skippedMdx.map((path) => relative(cwd, path)).join(", ")}`,
        );
    }

    const configOptions = {
        mode: DEV_MODE,
        configFile: args.config,
        defaultApplicationId: LIBRARY_APPLICATION_ID,
    };

    const context = await resolveCodegenContext(cwd, configOptions);
    await ensureGeneratedIn(context, { shouldAnnounce: true, shouldExitOnSignal: true, mode: DEV_MODE });
    const entryPath = createStorybookEntry(cwd);

    const watch = await resolveConfigWatch(
        cwd,
        { ...configOptions, configFile: context.configFile },
        context.configDependencies,
    );

    const execArgv = await resolveGlitterArgs(context.config, cwd);
    const headless = args.headless ? await startHeadlessDevDisplay(args.size) : undefined;

    try {
        return await runDevSupervisor({
            ...(signal === undefined ? {} : { signal }),
            entryPath,
            cwd,
            configFile: context.configFile,
            storybookConfig: args["storybook-config"] ?? "",
            execArgv,
            deployOutDir: context.config.deploy?.outDir,
            args: applicationArgs,
            mcpSocketPath: headless?.mcpSocketPath,
            headless: args.headless,
            watch,
        });
    } finally {
        headless?.stop();
    }
};

const createStorybookCommand = (options: StorybookOptions = {}) =>
    defineCommand({
        meta: {
            name: "storybook",
            description:
                "Explore native component stories with controls and hot reload; arguments after -- go to the application",
        },
        args: storybookArgs,
        run: ({ args, rawArgs }) =>
            runStorybook(args, {
                ...options,
                applicationArgs: options.applicationArgs ?? splitApplicationArgs(rawArgs).applicationArgs,
            }),
    });

export { createStorybookCommand };
