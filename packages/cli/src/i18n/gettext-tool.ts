import { readFileSync } from "node:fs";
import { type LongCliToolInvocation, runLongCliTool } from "../internal/run-cli-tool.js";

type GeneratedFile = {
    path: string;
    positions: (string | undefined)[];
};

const restorePositions = (text: string, { path, positions }: GeneratedFile): string =>
    text.replaceAll(
        new RegExp(`${RegExp.escape(path)}:(\\d+)`, "gu"),
        (position, line: string) => positions[Number(line) - 1] ?? position,
    );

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

const runGettextTool = async (invocation: LongCliToolInvocation, generated: GeneratedFile[] = []): Promise<void> => {
    process.stderr.write(generated.reduce(restorePositions, await runLongCliTool(invocation)));
};

export { restorePositions, runGettextTool, templatePositions };
