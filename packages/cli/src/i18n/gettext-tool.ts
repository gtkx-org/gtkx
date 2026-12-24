import { readFileSync } from "node:fs";
import { type LongCliToolInvocation, runLongCliTool } from "../internal/run-cli-tool.js";

/** A generated file that a gettext tool reads, with the position in the project that each of its lines stands for. */
type GeneratedFile = {
    path: string;
    positions: (string | undefined)[];
};

const restorePositions = (text: string, { path, positions }: GeneratedFile): string =>
    text.replaceAll(
        new RegExp(`${RegExp.escape(path)}:(\\d+)`, "gu"),
        (position, line: string) => positions[Number(line) - 1] ?? position,
    );

/** Lists, for each line of the catalog template at `path`, the last reference above it. */
const templatePositions = (path: string): (string | undefined)[] => {
    let position: string | undefined;

    return readFileSync(path, "utf8")
        .split("\n")
        .map((line) => {
            const reference = /^#: (\u2068[^\u2069]*\u2069:\d+|\S+)/u.exec(line)?.[1];
            position = reference?.replaceAll(/[\u2068\u2069]/gu, "") ?? position;

            return position;
        });
};

/** Runs a gettext tool and prints its warnings, which name positions in the project rather than in `generated`. */
const runGettextTool = async (invocation: LongCliToolInvocation, generated: GeneratedFile[] = []): Promise<void> => {
    process.stderr.write(generated.reduce(restorePositions, await runLongCliTool(invocation)));
};

export { restorePositions, runGettextTool, templatePositions };
