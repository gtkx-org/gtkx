import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");

test.each([
    { config: "tsconfig.lib.json", sources: "src", output: "dist" },
    { config: "tsconfig.app.json", sources: "src", output: "out-tsc" },
    { config: "tsconfig.test.json", sources: "tests", output: "out-tsc" },
])(
    "a build with $config after its output was deleted writes the unchanged modules too",
    ({ config, sources, output }) => {
        using project = mkdtempDisposableSync(join(tmpdir(), "gtkx-build-records-"));

        const writeModule = (name: string, value: number): void => {
            writeFileSync(
                join(project.path, sources, `${name}.ts`),
                `export const ${name}: number = ${String(value)};\n`,
            );
        };

        const build = (): string[] => {
            execFileSync(join(ROOT, "node_modules/.bin/tsc"), ["-p", config], { cwd: project.path });

            return readdirSync(join(project.path, output), { encoding: "utf8", recursive: true }).toSorted();
        };

        mkdirSync(join(project.path, sources));
        writeModule("changed", 1);
        writeModule("unchanged", 1);
        writeFileSync(join(project.path, "package.json"), JSON.stringify({ type: "module" }));

        writeFileSync(
            join(project.path, config),
            JSON.stringify({ extends: join(ROOT, config), compilerOptions: { types: [] } }),
        );

        const written = build();
        rmSync(join(project.path, output), { recursive: true });
        writeModule("changed", 2);
        expect(build()).toEqual(written);
    },
);
