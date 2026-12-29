import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const output = join(here, "..", ".vitepress", "cli");
const gtkx = join(dirname(createRequire(import.meta.url).resolve("@gtkx/cli/package.json")), "bin", "gtkx.js");
const SECTIONS = new Set(["ARGUMENTS", "OPTIONS", "COMMANDS"]);
const ROW = /^ *(\S.*?) {4}(.*?) *$/;
const USAGE = /^USAGE (.*?) *$/m;

const help = (command) =>
    execFileSync(process.execPath, [gtkx, ...command, "--help"], {
        encoding: "utf8",
        env: { ...process.env, NO_COLOR: "1" },
    });

const parseRow = (line) => {
    const match = ROW.exec(line);

    if (!match) {
        throw new Error(`Cannot read the help row "${line}".`);
    }

    return [match[1], match[2]];
};

const usage = (text) => {
    const match = USAGE.exec(text);

    if (!match) {
        throw new Error(`Cannot find the usage line in "${text}".`);
    }

    return ["```bash", match[1], "```"].join("\n");
};

const sections = (text) => {
    const blocks = text.split(/\n\s*\n/).map((block) => block.trim());

    return Object.fromEntries(
        blocks.flatMap((block, index) =>
            SECTIONS.has(block) ? [[block, (blocks[index + 1] ?? "").split("\n").map(parseRow)]] : [],
        ),
    );
};

const cell = (text) => text.replaceAll("|", "\\|");

const table = (header, rows) =>
    [`| ${header} | Description |`, "| --- | --- |", ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`)].join(
        "\n",
    );

const optionRows = (rows) => rows.map(([option, description]) => [`\`${option}\``, description]);

const commandRows = (command, rows) =>
    rows.map(([name, description]) => [`[\`${name}\`](#${["gtkx", ...command, name].join("-")})`, description]);

const write = (command) => {
    const text = help(command);
    const { ARGUMENTS = [], OPTIONS = [], COMMANDS = [] } = sections(text);
    const options = [...ARGUMENTS, ...OPTIONS];

    const blocks = [
        usage(text),
        ...(options.length > 0 ? [table("Option", optionRows(options))] : []),
        ...(COMMANDS.length > 0 ? [table("Command", commandRows(command, COMMANDS))] : []),
    ];

    writeFileSync(join(output, `${["gtkx", ...command].join("-")}.md`), `${blocks.join("\n\n")}\n`);

    for (const [name] of COMMANDS) {
        write([...command, name]);
    }
};

rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
write([]);
