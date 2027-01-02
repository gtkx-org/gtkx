import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempDisposableSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");

const writeScript = (directory: string): void => {
    mkdirSync(join(directory, "scripts"), { recursive: true });
    writeFileSync(join(directory, "scripts/script.ts"), "export {};\n");
};

test("the workspace's TypeScript project leaves out what a deployed example's build folder links to", () => {
    using workspace = mkdtempDisposableSync(join(tmpdir(), "gtkx-workspace-project-"));
    using run = mkdtempDisposableSync(join(tmpdir(), "gtkx-workspace-project-run-"));
    const example = join(workspace.path, "examples/app");
    const deployed = join(example, "build/x64/targets/flatpak/build/var");

    for (const config of ["tsconfig.base.json", "tsconfig.workspace.json"]) {
        copyFileSync(join(ROOT, config), join(workspace.path, config));
    }

    writeScript(example);
    writeScript(run.path);
    mkdirSync(deployed, { recursive: true });
    symlinkSync(run.path, join(deployed, "run"));

    const resolved = execFileSync(
        join(ROOT, "node_modules/.bin/tsc"),
        ["-p", "tsconfig.workspace.json", "--showConfig"],
        { cwd: workspace.path, encoding: "utf8" },
    );

    expect((JSON.parse(resolved) as { files: string[] }).files).toEqual(["./examples/app/scripts/script.ts"]);
});
