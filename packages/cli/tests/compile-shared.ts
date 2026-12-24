import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const compileShared = (output: string, source: string, args: string[] = []): void => {
    const sourcePath = `${output}.c`;
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(sourcePath, source);
    execFileSync(resolveExecutable("gcc"), ["-shared", "-fPIC", "-o", output, sourcePath, ...args]);
    unlinkSync(sourcePath);
};

export { compileShared };
