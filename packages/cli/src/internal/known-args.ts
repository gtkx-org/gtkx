import type { ArgDef, ArgsDef, CommandDef, Resolvable } from "citty";
import { camelCase, kebabCase } from "@gtkx/utils";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { applicationArgsHint, splitApplicationArgs } from "./application-args.js";
import { resolveValue } from "./resolvable.js";

type ArgumentToken = Exclude<
    ReturnType<typeof parseArgs<{ tokens: true; strict: false }>>["tokens"][number],
    { kind: "option-terminator" }
>;

type OptionToken = Extract<ArgumentToken, { kind: "option" }>;
type PositionalToken = Extract<ArgumentToken, { kind: "positional" }>;
type CommandShape = Pick<CommandDef, "args" | "subCommands">;

type CommandArguments = {
    positionals: string[];
    names: string[];
    config: ParseArgsOptionsConfig;
    booleans: Set<string>;
};

const HELP_OPTION = "help";
const HELP_SHORT = "h";

const nameVariants = (name: string): string[] => [...new Set([name, camelCase(name), kebabCase(name)])];

const optionConfig = (name: string, definition: ArgDef): ParseArgsOptionsConfig => {
    const type = definition.type === "boolean" ? "boolean" : "string";
    const aliases = "alias" in definition && definition.alias !== undefined ? [definition.alias].flat() : [];
    const short = aliases.find((alias) => alias.length === 1);
    const variants = [...nameVariants(name), ...aliases.filter((alias) => alias.length > 1)];

    return Object.fromEntries(
        variants.map((variant) => [variant, { type, ...(variant === name && short !== undefined && { short }) }]),
    );
};

const commandArguments = (args: ArgsDef): CommandArguments => {
    const positionals: string[] = [];
    const names: string[] = [];
    const config: ParseArgsOptionsConfig = { [HELP_OPTION]: { type: "boolean", short: HELP_SHORT } };
    const booleans: Set<string> = new Set();

    for (const [name, definition] of Object.entries(args)) {
        if (definition.type === "positional") {
            positionals.push(name.toUpperCase());
            continue;
        }

        const options = optionConfig(name, definition);
        names.push(name);
        Object.assign(config, options);

        if (definition.type === "boolean") {
            for (const variant of Object.keys(options)) {
                booleans.add(variant);
            }
        }
    }

    return { positionals, names, config, booleans };
};

const isKnown = (token: OptionToken, accepted: CommandArguments): boolean =>
    token.name in accepted.config ||
    (token.rawName.startsWith("--no-") && token.value === undefined && accepted.booleans.has(token.name.slice(3)));

const editDistance = (from: string, to: string): number => {
    let previous = Array.from({ length: to.length + 1 }, (_, index) => index);

    for (const [row, fromChar] of [...from].entries()) {
        const current = [row + 1];

        for (const [column, toChar] of [...to].entries()) {
            current.push(
                Math.min(
                    (previous[column + 1] ?? 0) + 1,
                    (current[column] ?? 0) + 1,
                    (previous[column] ?? 0) + (fromChar === toChar ? 0 : 1),
                ),
            );
        }

        previous = current;
    }

    return previous[to.length] ?? 0;
};

const closestOption = (name: string, names: string[]): string | undefined => {
    const spelled = kebabCase(name);
    const maxDistance = Math.max(2, Math.floor(spelled.length / 3));

    const ranked = names
        .map((candidate) => ({ candidate, distance: editDistance(spelled, candidate) }))
        .filter(({ distance }) => distance <= maxDistance)
        .sort((left, right) => left.distance - right.distance);

    return ranked[0]?.candidate;
};

const describeUnknown = (token: ArgumentToken, accepted: CommandArguments): string => {
    if (token.kind === "positional") {
        return token.value;
    }

    const closest = token.rawName.startsWith("--") ? closestOption(token.name, accepted.names) : undefined;

    return closest === undefined ? token.rawName : `${token.rawName} (did you mean --${closest}?)`;
};

const listAccepted = ({ positionals, names }: CommandArguments): string => {
    const accepted = [...positionals, ...names.map((name) => `--${name}`)];
    const last = accepted.pop();

    if (last === undefined) {
        return "takes no arguments";
    }

    return `takes ${accepted.length === 0 ? last : `${accepted.join(", ")} and ${last}`}`;
};

const unknownArgumentsError = (
    command: string,
    unknown: ArgumentToken[],
    accepted: CommandArguments,
    applicationHint: string | undefined,
): Error => {
    const hint = applicationHint === undefined ? "" : ` ${applicationHint}`;

    return new Error(
        `Unknown argument${unknown.length === 1 ? "" : "s"} for ${command}: ` +
            `${unknown.map((token) => describeUnknown(token, accepted)).join(", ")}. ` +
            `${command} ${listAccepted(accepted)}; run "${command} --help" for details.${hint}`,
    );
};

const misplacedOptionsError = (command: string, name: string, rawArgs: string[]): Error =>
    new Error(`Put the options of ${command} after "${name}", as in "${[command, ...rawArgs].join(" ")}".`);

const assertKnownSubCommandArgs = async (
    command: string,
    { value: name, index }: PositionalToken,
    subCommand: Resolvable<CommandShape>,
    rawArgs: string[],
): Promise<void> => {
    const subCommandName = `${command} ${name}`;
    const subCommandArgs = rawArgs.toSpliced(index, 1);
    await assertKnownArgs(subCommandName, await resolveValue(subCommand), subCommandArgs, undefined);

    if (index > 0) {
        throw misplacedOptionsError(subCommandName, name, subCommandArgs);
    }
};

const assertKnownArgs = async (
    command: string,
    definition: CommandShape,
    rawArgs: string[],
    applicationCommand: string | undefined,
): Promise<void> => {
    const accepted = commandArguments(await resolveValue(definition.args ?? {}));

    const { tokens } = parseArgs({
        args: rawArgs,
        options: accepted.config,
        allowPositionals: true,
        tokens: true,
        strict: false,
    });

    const subCommands = await resolveValue(definition.subCommands ?? {});
    const positionals = tokens.filter((token) => token.kind === "positional");
    const [first] = positionals;

    const subCommand =
        first !== undefined && Object.hasOwn(subCommands, first.value) ? subCommands[first.value] : undefined;

    if (first !== undefined && subCommand !== undefined) {
        await assertKnownSubCommandArgs(command, first, subCommand, rawArgs);

        return;
    }

    const hasSubCommands = Object.keys(subCommands).length > 0;

    const unknown = [
        ...tokens.filter((token): token is OptionToken => token.kind === "option" && !isKnown(token, accepted)),
        ...(hasSubCommands ? [] : positionals.slice(accepted.positionals.length)),
    ];

    const [passed] = unknown.map((token) => rawArgs[token.index]);

    if (passed !== undefined) {
        const hint = applicationCommand === undefined ? undefined : applicationArgsHint(applicationCommand, passed);
        throw unknownArgumentsError(command, unknown, accepted, hint);
    }
};

const withKnownArgs = <T extends ArgsDef>(
    name: string,
    command: CommandDef<T>,
    shouldForwardApplicationArgs = false,
): CommandDef<T> => ({
    ...command,
    setup: async (context): Promise<void> => {
        await assertKnownArgs(
            `gtkx ${name}`,
            command,
            splitApplicationArgs(context.rawArgs).cliArgs,
            shouldForwardApplicationArgs ? name : undefined,
        );

        await command.setup?.(context);
    },
});

export { withKnownArgs };
