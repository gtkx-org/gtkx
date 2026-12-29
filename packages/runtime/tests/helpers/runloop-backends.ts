import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

type RunloopBackend = {
    name: string;
    env: NodeJS.ProcessEnv;
};

const directory = mkdtempSync(join(tmpdir(), "gtkx-runloop-"));
const hideLibuv = join(directory, "hide-libuv.so");

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "../../../native/tools/hide-libuv.c"),
    "-o",
    hideLibuv,
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const runloopBackends: RunloopBackend[] = [
    { name: "libuv", env: process.env },
    { name: "Node-API", env: { ...process.env, LD_PRELOAD: hideLibuv } },
];

export { runloopBackends };
