import type { PositionalArgDef, StringArgDef } from "citty";
import { realpathSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { applicationArgsHint } from "./application-args.js";

type EntryCommand = { name: string; forwardsApplicationArgs: boolean };

const DEFAULT_ENTRY_BASE = "src/index";
const DEFAULT_ENTRY_EXTENSIONS = [".tsx", ".jsx", ".ts", ".js"];
const DEFAULT_ENTRY_CANDIDATES = DEFAULT_ENTRY_EXTENSIONS.map((extension) => `${DEFAULT_ENTRY_BASE}${extension}`);
const DEFAULT_ENTRY = `${DEFAULT_ENTRY_BASE}{${DEFAULT_ENTRY_EXTENSIONS.join(",")}}`;

const cwdArg: { cwd: StringArgDef } = {
    cwd: {
        type: "string",
        description: "Project root (default: current working directory)",
    },
};

const configArg: { config: StringArgDef } = {
    config: {
        type: "string",
        description: "Project-relative configuration file (default: gtkx.config.*)",
    },
};

const entryArg: { entry: PositionalArgDef; cwd: StringArgDef } = {
    entry: {
        type: "positional",
        description: `Entry file (default: ${DEFAULT_ENTRY})`,
        required: false,
    },
    ...cwdArg,
};

const resolveCwd = (args: { cwd?: string }): string => (args.cwd ? realpathSync(args.cwd) : process.cwd());
const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

const missingDefaultEntryError = (cwd: string): Error =>
    new Error(
        `No entry file found in ${cwd}. Looked for ${DEFAULT_ENTRY_CANDIDATES.join(", ")}; ` +
            "pass the entry file as an argument.",
    );

const resolveDefaultEntry = (cwd: string): string => {
    for (const candidate of DEFAULT_ENTRY_CANDIDATES) {
        const path = resolve(cwd, candidate);

        if (isFile(path)) {
            return path;
        }
    }

    throw missingDefaultEntryError(cwd);
};

const entryHint = (command: EntryCommand, entry: string): string =>
    command.forwardsApplicationArgs
        ? applicationArgsHint(command.name, entry)
        : `gtkx ${command.name} takes no application arguments.`;

const resolveGivenEntry = (cwd: string, entry: string, command: EntryCommand): string => {
    const path = resolve(cwd, entry);
    const extension = extname(path);

    if ([".cjs", ".cts"].includes(extension)) {
        throw new Error(`Application entry must use ESM: ${path}`);
    }

    if (![...DEFAULT_ENTRY_EXTENSIONS, ".mjs", ".mts"].includes(extension)) {
        throw new Error(
            `Application entry must be a JavaScript or TypeScript module: ${path}. ${entryHint(command, entry)}`,
        );
    }

    if (!isFile(path)) {
        throw new Error(`No entry file at ${path}.`);
    }

    return path;
};

const resolveEntry = (cwd: string, entry: string | undefined, command: EntryCommand): string =>
    entry ? resolveGivenEntry(cwd, entry, command) : resolveDefaultEntry(cwd);

export { configArg, cwdArg, DEFAULT_ENTRY_BASE, type EntryCommand, entryArg, resolveCwd, resolveEntry };
