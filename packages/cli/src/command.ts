import type { ServerOptions } from "@gtkx/mcp/server";
import { type ArgsDef, type CommandDef, defineCommand, renderUsage } from "citty";
import { withoutApplicationArgs } from "./internal/application-args.js";
import { withErrorBoundary } from "./internal/errors.js";
import { withKnownOptions } from "./internal/known-options.js";
import { resolveValue } from "./internal/resolvable.js";
import packageManifest from "../package.json" with { type: "json" };

type CommandOptions = Pick<ServerOptions, "signal" | "transport" | "socketPath"> & {
    applicationArgs?: string[];
    onError?: (cause: unknown) => never;
};

const meta = {
    name: "gtkx",
    version: packageManifest.version,
    description: "Create, develop, and package Linux applications with GTKX",
};

/* TODO: citty's usage line joins a command's name only to its immediate parent's, and lists the subcommands of a
 * command that also runs on its own as if one were required. So every subcommand is named by its path below `gtkx`,
 * as in `mcp init`, and `showCommandUsage` renders each usage under `gtkx` with such subcommands in brackets. Remove
 * the naming here and the brackets once citty renders the whole command path and marks those subcommands optional.
 * https://github.com/gtkx-org/gtkx/issues/2028
 */
const withSubCommands = <T extends ArgsDef>(
    command: CommandDef<T>,
    onError?: (cause: unknown) => never,
    path: string[] = [],
): CommandDef<T> => {
    const { subCommands, run } = command;
    if (subCommands === undefined) return command;
    return {
        ...command,
        /* TODO: citty runs a command's own `run` after the subcommand it dispatched, so `run` is skipped when the
         * first argument names a subcommand; `withKnownOptions` rejects anything before that name. Remove once citty
         * skips it itself.
         * https://github.com/gtkx-org/gtkx/issues/2040
         */
        ...(run !== undefined && {
            run: async (context): Promise<unknown> => {
                const [first] = context.rawArgs;

                return first !== undefined && Object.hasOwn(await resolveValue(subCommands), first)
                    ? undefined
                    : await run(context);
            },
        }),
        subCommands: async () =>
            Object.fromEntries(
                Object.entries(await resolveValue(subCommands)).map(([name, subCommand]) => [
                    name,
                    async () => {
                        const resolved = await resolveValue(subCommand);
                        const subPath = [...path, name];
                        const subMeta = { ...(await resolveValue(resolved.meta ?? {})), name: subPath.join(" ") };

                        return withSubCommands(
                            withErrorBoundary({ ...resolved, meta: subMeta }, onError),
                            onError,
                            subPath,
                        );
                    },
                ]),
            ),
    };
};

const getSubCommandNames = async <T extends ArgsDef>(command: CommandDef<T>): Promise<string[]> => {
    const listed = await Promise.all(
        Object.entries(await resolveValue(command.subCommands ?? {})).map(async ([name, subCommand]) => {
            const { hidden, alias } = await resolveValue((await resolveValue(subCommand)).meta ?? {});

            return hidden === true ? [] : [name, ...[alias ?? []].flat()];
        }),
    );

    return listed.flat();
};

const showCommandUsage = async <T extends ArgsDef>(command: CommandDef<T>, parent?: CommandDef<T>): Promise<void> => {
    const usage = await renderUsage(command, parent && { meta });
    const names = command.run === undefined ? [] : await getSubCommandNames(command);
    const listedLast = new RegExp(` (${RegExp.escape(names.join("|"))})(?=\u001B\\[39m$|$)`, "m");

    console.log(`${names.length === 0 ? usage : usage.replace(listedLast, " [$1]")}\n`);
};

const withVersionSkewWarning = async <T extends ArgsDef>(command: CommandDef<T>): Promise<CommandDef<T>> => {
    const { withVersionSkewCheck } = await import("./upgrade/version-skew.js");

    return withVersionSkewCheck(command);
};

const createCommand = (options: CommandOptions = {}) => {
    const forwarding = <T extends ArgsDef>(name: string, command: CommandDef<T>): CommandDef<T> =>
        withKnownOptions(name, command, true);
    const standalone = <T extends ArgsDef>(name: string, command: CommandDef<T>): CommandDef<T> =>
        withKnownOptions(name, withoutApplicationArgs(name, command, options.applicationArgs));

    const root = defineCommand({
        meta,
        subCommands: {
            storybook: async () => {
                const { createStorybookCommand } = await import("./commands/storybook.js");

                return forwarding("storybook", await withVersionSkewWarning(createStorybookCommand(options)));
            },
            dev: async () => {
                const { createDevCommand } = await import("./commands/dev.js");

                return forwarding("dev", await withVersionSkewWarning(createDevCommand(options)));
            },
            build: async () => {
                const { build } = await import("./commands/build.js");

                return standalone("build", await withVersionSkewWarning(build));
            },
            deploy: async () => {
                const { deploy } = await import("./commands/deploy.js");

                return standalone("deploy", await withVersionSkewWarning(deploy));
            },
            codegen: async () => {
                const { codegen } = await import("./commands/codegen.js");

                return standalone("codegen", await withVersionSkewWarning(codegen));
            },
            docs: async () => {
                const { docs } = await import("./commands/docs.js");

                return standalone("docs", docs);
            },
            mcp: async () => {
                const { createMcpCommand } = await import("./commands/mcp.js");

                return standalone("mcp", await withVersionSkewWarning(createMcpCommand(options)));
            },
            create: async () => {
                const { scaffoldCommand } = await import("create-gtkx");

                return standalone("create", scaffoldCommand);
            },
            cleanup: async () => {
                const { cleanup } = await import("./commands/cleanup.js");

                return standalone("cleanup", cleanup);
            },
            upgrade: async () => {
                const { upgrade } = await import("./commands/upgrade.js");

                return standalone("upgrade", upgrade);
            },
        },
    });

    return withSubCommands(root, options.onError);
};

export { createCommand, showCommandUsage };
