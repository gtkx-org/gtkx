import type { z } from "zod";
import { spawnSync } from "node:child_process";
import { mkdtempDisposableSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { configSchema } from "../src/config.js";
import {
    type AgentsOptions,
    type Config,
    type ControlledProp,
    type DeployAppImageOptions,
    type DeployAppImageSigningOptions,
    type DeployBrandingOptions,
    type DeployDebOptions,
    type DeployDebPackageRelationOptions,
    type DeployDebSigningOptions,
    type DeployDesktopActionOptions,
    type DeployDeveloperOptions,
    type DeployExtraFileOptions,
    type DeployFileAssociationOptions,
    type DeployFlatpakOptions,
    type DeployFlatpakSigningOptions,
    type DeployFlatpakSourceOptions,
    type DeployNodeOptions,
    type DeployOptions,
    type DeployPackageRelationOptions,
    type DeployRelationsOptions,
    type DeployReleaseOptions,
    type DeployRpmOptions,
    type DeployRpmSigningOptions,
    type DeployScreenshotOptions,
    type DeployScriptsOptions,
    type DeploySigningOptions,
    type DeployToolsOptions,
    type DeprecationsOptions,
    defineConfig,
    type ElementConfigOptions,
    type ElementPropsExport,
    type ElementsOptions,
    type FutureOptions,
    loadConfig,
    type McpOptions,
    mergeConfig,
    type ModuleExport,
    type ReactCompilerOptions,
    type ViteOptions,
} from "../src/index.js";
import createConfigPlugin from "../src/vite-plugin.js";

const project = () => mkdtempDisposableSync(join(tmpdir(), "gtkx-config-test-"));

const config = (applicationId = "org.gtkx.test") =>
    `export default { applicationId: "${applicationId}", codegen: false };`;

describe("project configuration", () => {
    it.each(["ts", "mjs", "json", "jsonc", "yaml"])("loads a %s project configuration", async (extension) => {
        using directory = project();

        const contents =
            extension === "yaml"
                ? "applicationId: org.gtkx.test\ncodegen: false\n"
                : extension.startsWith("json")
                  ? '{"applicationId":"org.gtkx.test","codegen":false}'
                  : config();

        writeFileSync(join(directory.path, `gtkx.config.${extension}`), contents);

        expect(await loadConfig(directory.path)).toMatchObject({
            root: directory.path,
            config: { applicationId: "org.gtkx.test", codegen: false },
        });
    });

    it("merges a defined configuration and applies an explicitly selected environment", async () => {
        using directory = project();

        const merged = mergeConfig(defineConfig({ applicationId: "org.gtkx.base" }), {
            applicationId: "org.gtkx.base",
            codegen: false,
        });

        expect(merged).toMatchObject({ applicationId: "org.gtkx.base", codegen: false });
        mkdirSync(join(directory.path, "config"));
        mkdirSync(join(directory.path, "shared"));
        writeFileSync(join(directory.path, "gtkx.config.ts"), 'export default { extends: "./shared" };');

        writeFileSync(
            join(directory.path, "shared/gtkx.config.json"),
            '{"applicationId":"org.gtkx.default","codegen":false}',
        );

        writeFileSync(
            join(directory.path, "config/custom.ts"),
            `export default {
            applicationId: "org.gtkx.selected", codegen: false,
            $development: { applicationId: "org.gtkx.development" },
        };`,
        );

        const selected = await loadConfig(directory.path, { configFile: "config/custom.ts", mode: "development" });
        expect(selected.config.applicationId).toBe("org.gtkx.development");
        expect((await loadConfig(directory.path)).config.applicationId).toBe("org.gtkx.default");

        expect((await loadConfig(directory.path, { configFile: "gtkx.config.ts" })).config.applicationId).toBe(
            "org.gtkx.default",
        );
    });

    it("merges the mode blocks of both configurations and applies the one for the selected mode", async () => {
        using directory = project();

        const merged = mergeConfig(
            { applicationId: "org.gtkx.app", $development: { codegen: false, libraries: ["Gdk-4.0"] } },
            {
                $development: { applicationId: "org.gtkx.app.Devel" },
                $production: { sourceMaps: false },
            },
        );

        writeFileSync(join(directory.path, "gtkx.config.json"), JSON.stringify(defineConfig(merged)));

        expect((await loadConfig(directory.path, { mode: "development" })).config).toEqual({
            applicationId: "org.gtkx.app.Devel",
            codegen: false,
            libraries: ["Gdk-4.0"],
        });

        expect((await loadConfig(directory.path, { mode: "production" })).config).toEqual({
            applicationId: "org.gtkx.app",
            sourceMaps: false,
        });
    });

    it("types defined and merged configurations so that a project can emit their declarations", () => {
        using directory = project();
        mkdirSync(join(directory.path, "node_modules/@gtkx"), { recursive: true });

        symlinkSync(
            fileURLToPath(new URL("..", import.meta.url)),
            join(directory.path, "node_modules/@gtkx/config"),
            "dir",
        );

        writeFileSync(join(directory.path, "package.json"), '{ "type": "module" }');

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            `import { defineConfig, mergeConfig } from "@gtkx/config";
            export const shared = defineConfig({ applicationId: "org.gtkx.app" });
            export default mergeConfig(shared, { $development: { applicationId: "org.gtkx.app.Devel" } });`,
        );

        const result = spawnSync(
            fileURLToPath(new URL("../../../node_modules/.bin/tsc", import.meta.url)),
            ["--module", "nodenext", "--skipLibCheck", "--declaration", "--emitDeclarationOnly", "gtkx.config.ts"],
            { cwd: directory.path, encoding: "utf8", timeout: 30_000 },
        );

        expect(result.stdout).toBe("");
        expect(result.status).toBe(0);
    });

    it("keeps the production application ID as the translation domain in every environment", () => {
        using directory = project();

        const script = `
            import assert from "node:assert/strict";
            import { mkdirSync, writeFileSync } from "node:fs";
            import { join } from "node:path";
            import { loadConfig } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
            const root = ${JSON.stringify(directory.path)};
            writeFileSync(join(root, "gtkx.config.ts"), 'export default { extends: "./base.json", applicationId: "org.gtkx.app", $development: { applicationId: "org.gtkx.app.Devel" } };');
            writeFileSync(join(root, "base.json"), JSON.stringify({
                codegen: false,
                $development: { codegen: true },
                $production: { applicationId: "org.gtkx.shared" },
            }));
            const summary = async (mode) => {
                const { config, translationDomain } = await loadConfig(root, { mode });
                return [config.applicationId, config.codegen, translationDomain];
            };
            assert.deepEqual(await summary("development"), ["org.gtkx.app.Devel", true, "org.gtkx.app"]);
            assert.deepEqual(await summary("production"), ["org.gtkx.app", false, "org.gtkx.app"]);
            assert.deepEqual(await summary("test"), ["org.gtkx.app", false, "org.gtkx.app"]);
        `;

        const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
            encoding: "utf8",
            timeout: 30_000,
        });

        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
    });

    it("loads named ESM exports and configuration metadata", () => {
        using directory = project();

        writeFileSync(
            join(directory.path, "gtkx.config.mts"),
            'export const applicationId = "org.gtkx.named"; export const codegen = false; export const $meta = { name: "Named configuration" };',
        );

        const script = `
            import assert from "node:assert/strict";
            import { loadConfig } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
            const loaded = await loadConfig(${JSON.stringify(directory.path)});
            assert.equal(loaded.config.applicationId, "org.gtkx.named");
            assert.equal(loaded.config.codegen, false);
        `;

        const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
            encoding: "utf8",
            timeout: 30_000,
        });

        expect(result.status).toBe(0);
    });

    it("reuses the compiled code of a configuration in the next process that loads it", () => {
        using directory = project();
        const cache = join(directory.path, "cache");
        writeFileSync(join(directory.path, "gtkx.config.ts"), config());

        const script = `
            import { loadConfig } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
            await loadConfig(${JSON.stringify(directory.path)});
            await loadConfig(${JSON.stringify(directory.path)});
        `;

        const loadInProcess = (): string[] => {
            const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
                env: { ...process.env, NODE_COMPILE_CACHE: cache, NODE_DISABLE_COMPILE_CACHE: undefined },
                encoding: "utf8",
                timeout: 30_000,
            });

            expect(result.status).toBe(0);

            return readdirSync(cache, { encoding: "utf8", recursive: true }).toSorted();
        };

        const entries = loadInProcess();
        expect(entries).not.toHaveLength(0);
        expect(loadInProcess()).toEqual(entries);
    });

    it("reloads native ESM configuration and recovers after invalid or missing imports", () => {
        using directory = project();

        const script = `
            import assert from "node:assert/strict";
            import { mkdirSync, writeFileSync } from "node:fs";
            import { join } from "node:path";
            import { createConfigReloader } from ${JSON.stringify(new URL("../src/internal.ts", import.meta.url).href)};
            const root = ${JSON.stringify(directory.path)};
            const write = (path, content) => writeFileSync(join(root, path), content);
            write("package.json", JSON.stringify({
                type: "module",
                imports: { "#value": "./value.ts", "#created": "./mapped/settings.mts" },
            }));
            write("gtkx.config.ts", 'import base from "./base.js"; export default { ...base, codegen: false };');
            write("base.ts", 'import applicationId from "#value"; export default { applicationId };');
            write("value.ts", 'export default "org.gtkx.first";');
            const reloader = await createConfigReloader(root);
            assert.equal((await reloader.reload()).config.applicationId, "org.gtkx.first");
            write("value.ts", 'export default "invalid";');
            await assert.rejects(reloader.reload());
            write("value.ts", 'export default "org.gtkx.second";');
            assert.equal((await reloader.reload()).config.applicationId, "org.gtkx.second");
            write("value.ts", 'export default {');
            await assert.rejects(reloader.reload());
            write("value.ts", 'export default "org.gtkx.repaired";');
            assert.equal((await reloader.reload()).config.applicationId, "org.gtkx.repaired");
            for (const [source, directory, extension] of [
                ["./typescript/settings.js", "typescript", "ts"],
                ["./module/settings.mjs", "module", "mts"],
                ["#created", "mapped", "mts"],
            ]) {
                write("base.ts", 'export { default } from "' + source + '";');
                await assert.rejects(reloader.reload());
                mkdirSync(join(root, directory));
                const applicationId = "org.gtkx." + directory;
                write(directory + "/settings." + extension, 'export default { applicationId: "' + applicationId + '" };');
                assert.equal((await reloader.reload()).config.applicationId, applicationId);
            }
            write("gtkx.config.ts", 'export default { extends: ' + JSON.stringify(join(root, "layers/base.jsonc")) + ', codegen: false };');
            await assert.rejects(reloader.reload());
            mkdirSync(join(root, "layers"));
            write("layers/base.jsonc", '{ "applicationId": "org.gtkx.layer" }');
            assert.equal((await reloader.reload()).config.applicationId, "org.gtkx.layer");
            write("layers/base.jsonc", '{');
            await assert.rejects(reloader.reload());
            write("layers/base.jsonc", '{ "applicationId": "org.gtkx.layerrepaired" }');
            assert.equal((await reloader.reload()).config.applicationId, "org.gtkx.layerrepaired");
            write("gtkx.config.ts", 'export default { extends: "./directory", codegen: false };');
            await assert.rejects(reloader.reload());
            mkdirSync(join(root, "directory"));
            write("directory/gtkx.config.ts", 'export default { applicationId: "org.gtkx.directory" };');
            assert.equal((await reloader.reload()).config.applicationId, "org.gtkx.directory");
        `;

        const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
            encoding: "utf8",
            timeout: 30_000,
        });

        expect(result.status).toBe(0);
    });

    it("reports the file and line of an error in a configuration module", () => {
        using directory = project();

        const script = `
            import assert from "node:assert/strict";
            import { realpathSync, writeFileSync } from "node:fs";
            import { join } from "node:path";
            import { loadConfig } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
            const root = realpathSync(${JSON.stringify(directory.path)});
            const write = (path, lines) => writeFileSync(join(root, path), lines.join("\\n"));
            const assertLocated = (location) =>
                assert.rejects(loadConfig(root), (error) => error.message.includes(join(root, location)));
            write("package.json", ['{ "type": "module" }']);
            write("gtkx.config.ts", ["export default {", '    applicationId: "org.gtkx.test"', "    codegen: false,", "};"]);
            await assertLocated("gtkx.config.ts:3");
            write("gtkx.config.ts", ["const codegen = false;", "const codegen: boolean = true;", "export default { codegen };"]);
            await assertLocated("gtkx.config.ts:2");
            write("gtkx.config.ts", ["export default {", "    applicationId,", "};"]);
            await assertLocated("gtkx.config.ts:2");
            write("gtkx.config.ts", ["export default async () => ({", "    codegen: false,", "    applicationId,", "});"]);
            await assertLocated("gtkx.config.ts:3");
            write("gtkx.config.ts", ['import settings from "./settings.js";', "export default settings;"]);
            write("settings.js", ["export default {", "    codegen: false", '    applicationId: "org.gtkx.test",', "};"]);
            await assertLocated("settings.js:3");
        `;

        const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
            encoding: "utf8",
            timeout: 30_000,
        });

        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
    });

    it("rejects CommonJS configuration entries while accepting linked external dependencies", () => {
        using directory = project();
        using external = project();

        const script = `
            import assert from "node:assert/strict";
            import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
            import { join } from "node:path";
            import { loadConfig } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
            const root = ${JSON.stringify(directory.path)};
            const dependency = ${JSON.stringify(external.path)};
            const write = (path, content) => writeFileSync(join(root, path), content);
            write("package.json", JSON.stringify({ type: "module" }));
            for (const extension of ["cjs", "cts"]) {
                const name = "gtkx.config." + extension;
                write(name, 'module.exports = { applicationId: "org.gtkx.commonjs", codegen: false };');
                await assert.rejects(loadConfig(root));
                await assert.rejects(loadConfig(root, { configFile: name }));
                rmSync(join(root, name));
            }
            mkdirSync(join(root, "node_modules"));
            writeFileSync(join(dependency, "package.json"), JSON.stringify({ name: "external-settings", main: "index.cjs" }));
            writeFileSync(join(dependency, "index.cjs"), 'module.exports = "org.gtkx.external";');
            symlinkSync(dependency, join(root, "node_modules/external-settings"), "dir");
            write("gtkx.config.ts", 'import applicationId from "external-settings"; export default { applicationId, codegen: false };');
            assert.equal((await loadConfig(root)).config.applicationId, "org.gtkx.external");
        `;

        const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
            encoding: "utf8",
            timeout: 30_000,
        });

        expect(result.status).toBe(0);
    });

    it("reports graduated flags once per project and lets supervisors own their warnings", () => {
        using first = project();
        using second = project();

        for (const directory of [first, second]) {
            writeFileSync(
                join(directory.path, "gtkx.config.ts"),
                'export default { applicationId: "org.gtkx.test", codegen: false, future: { v2TreeShaking: true } };',
            );
        }

        const script = `
            import { loadConfig } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
            const first = ${JSON.stringify(first.path)};
            const second = ${JSON.stringify(second.path)};
            await loadConfig(first, { shouldWarnGraduatedFuture: false });
            await loadConfig(first);
            await loadConfig(first);
            await loadConfig(second);
            await loadConfig(second);
        `;

        const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
            encoding: "utf8",
            timeout: 30_000,
        });

        expect(result.status).toBe(0);
        expect(result.stderr.match(/ignores graduated future flags/g)).toHaveLength(2);
    });

    it("accepts the v3ControlledRestore future flag without reporting it as graduated", async () => {
        using directory = project();

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            'export default { applicationId: "org.gtkx.test", codegen: false, future: { v3ControlledRestore: true } };',
        );

        const script = `
            import { loadConfig } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
            await loadConfig(${JSON.stringify(directory.path)});
        `;

        const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
            encoding: "utf8",
            timeout: 30_000,
        });

        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            'export default { applicationId: "org.gtkx.test", codegen: false, future: { v3ControlledRestore: "yes" } };',
        );

        await expect(loadConfig(directory.path)).rejects.toThrow();
    });

    it("loads a configuration without an application ID only for a package that is not an application", async () => {
        using directory = project();
        const library = defineConfig({ libraries: ["Gio-2.0"], codegen: false });
        writeFileSync(join(directory.path, "gtkx.config.ts"), `export default ${JSON.stringify(library)};`);
        await expect(loadConfig(directory.path)).rejects.toThrow();

        expect(await loadConfig(directory.path, { defaultApplicationId: "org.gtkx.Library" })).toMatchObject({
            isApplication: false,
            translationDomain: "org.gtkx.Library",
            config: { applicationId: "org.gtkx.Library", libraries: ["Gio-2.0"] },
        });

        using application = project();
        writeFileSync(join(application.path, "gtkx.config.ts"), config());

        expect(await loadConfig(application.path, { defaultApplicationId: "org.gtkx.Library" })).toMatchObject({
            isApplication: true,
            config: { applicationId: "org.gtkx.test" },
        });
    });

    it("rejects missing, invalid and out-of-project configurations", async () => {
        using directory = project();
        await expect(loadConfig(directory.path)).rejects.toThrow();
        writeFileSync(join(directory.path, "gtkx.config.ts"), config("invalid"));
        await expect(loadConfig(directory.path)).rejects.toThrow();
        writeFileSync(join(directory.path, "elsewhere.ts"), config());
        const nested = join(directory.path, "app");
        mkdirSync(nested);
        await expect(loadConfig(nested, { configFile: "../elsewhere.ts" })).rejects.toThrow();

        await expect(loadConfig(directory.path, { configFile: "elsewhere.ts" })).resolves.toMatchObject({
            config: { applicationId: "org.gtkx.test" },
        });
    });

    it("takes glitter as a boolean and serves it through Vite in place of future.v3UseGlitter", async () => {
        const load = async (options: object) => {
            using directory = project();

            writeFileSync(
                join(directory.path, "gtkx.config.json"),
                JSON.stringify({ applicationId: "org.gtkx.test", codegen: false, ...options }),
            );

            const server = await createServer({
                configFile: false,
                root: directory.path,
                plugins: [createConfigPlugin({ name: "config-integration" })],
                server: { middlewareMode: true },
                appType: "custom",
            });

            try {
                return await server.ssrLoadModule("virtual:gtkx-config");
            } finally {
                await server.close();
            }
        };

        const future = { v3UseGlitter: true };
        await expect(load({})).resolves.toMatchObject({ future: { v3UseGlitter: false } });
        await expect(load({ future })).resolves.toMatchObject({ future });
        await expect(load({ glitter: true })).resolves.toMatchObject({ future });
        await expect(load({ glitter: false, future })).resolves.toMatchObject({ future: { v3UseGlitter: false } });
        await expect(load({ glitter: { version: "50.37" } })).rejects.toThrow();
    });

    it("takes Vite plugins and no other Vite option", async () => {
        const load = async (vite: string) => {
            using directory = project();

            writeFileSync(
                join(directory.path, "gtkx.config.ts"),
                `const notes = () => ({ name: "notes" });
                export default { applicationId: "org.gtkx.test", codegen: false, vite: ${vite} };`,
            );

            return (await loadConfig(directory.path)).config.vite;
        };

        expect(await load("{ plugins: [notes(), [false]] }")).toEqual({ plugins: [{ name: "notes" }, [false]] });
        await expect(load("{ plugins: [notes] }")).rejects.toThrow();
        await expect(load("{ plugins: notes() }")).rejects.toThrow();
        await expect(load("{ build: { minify: false } }")).rejects.toThrow();
    });

    it.each(["breaks", "preDepends"])("rejects RPM entries for the Debian-only %s relation", async (relation) => {
        using rejected = project();
        using accepted = project();

        const write = (root: string, entries: Record<string, string[]>) =>
            writeFileSync(
                join(root, "gtkx.config.json"),
                JSON.stringify({
                    applicationId: "org.gtkx.test",
                    codegen: false,
                    deploy: { relations: { [relation]: entries } },
                }),
            );

        write(rejected.path, { deb: ["other"], rpm: ["other"] });
        write(accepted.path, { deb: ["other"] });
        await expect(loadConfig(rejected.path)).rejects.toThrow();

        await expect(loadConfig(accepted.path)).resolves.toMatchObject({
            config: { deploy: { relations: { [relation]: { deb: ["other"] } } } },
        });
    });

    it.each(["deb", "rpm"])("takes only absolute destinations in deploy.%s.extraFiles", async (target) => {
        const load = async (destination: string) => {
            using directory = project();

            writeFileSync(
                join(directory.path, "gtkx.config.json"),
                JSON.stringify({
                    applicationId: "org.gtkx.test",
                    codegen: false,
                    deploy: { [target]: { extraFiles: { [destination]: "policy.json" } } },
                }),
            );

            return await loadConfig(directory.path);
        };

        await expect(load("/etc/example/policy.json")).resolves.toMatchObject({
            config: { deploy: { [target]: { extraFiles: { "/etc/example/policy.json": "policy.json" } } } },
        });

        for (const destination of ["etc/example/policy.json", "/etc/../policy.json", "/etc/example/", "/"]) {
            await expect(load(destination)).rejects.toThrow();
        }
    });

    it("serves the resolved project configuration through Vite", async () => {
        using directory = project();
        writeFileSync(join(directory.path, "gtkx.config.ts"), config());

        const server = await createServer({
            configFile: false,
            root: directory.path,
            plugins: [createConfigPlugin({ name: "config-integration" })],
            server: { middlewareMode: true },
            appType: "custom",
        });

        try {
            const result = await server.ssrLoadModule("virtual:gtkx-config");
            expect(result).toMatchObject({ applicationId: "org.gtkx.test", future: { v3ControlledRestore: false } });
        } finally {
            await server.close();
        }
    });

    it("serves the future flags a configuration turns on through Vite", async () => {
        using directory = project();

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            'export default { applicationId: "org.gtkx.test", codegen: false, future: { v3ControlledRestore: true } };',
        );

        const server = await createServer({
            configFile: false,
            root: directory.path,
            plugins: [createConfigPlugin({ name: "config-integration" })],
            server: { middlewareMode: true },
            appType: "custom",
        });

        try {
            const result = await server.ssrLoadModule("virtual:gtkx-config");
            expect(result).toMatchObject({ future: { v3ControlledRestore: true } });
        } finally {
            await server.close();
        }
    });

    it("validates the controlled props an element config declares and serves them through Vite", async () => {
        using missingSignal = project();
        using shortRange = project();
        using accepted = project();

        const write = (root: string, controlledProps: unknown) =>
            writeFileSync(
                join(root, "gtkx.config.json"),
                JSON.stringify({
                    applicationId: "org.gtkx.test",
                    codegen: false,
                    elements: { config: { GtkScaleButton: { controlledProps } } },
                }),
            );

        const value = {
            signal: "value-changed",
            reportedBy: ["notify::value"],
            enabledBy: ["sensitive", "canFocus"],
            range: ["lower", "upper", "pageSize"],
        };

        write(missingSignal.path, { value: { reportedBy: ["value-changed"] } });
        write(shortRange.path, { value: { signal: "value-changed", range: ["lower"] } });
        write(accepted.path, { value });
        await expect(loadConfig(missingSignal.path)).rejects.toThrow();
        await expect(loadConfig(shortRange.path)).rejects.toThrow();

        const server = await createServer({
            configFile: false,
            root: accepted.path,
            plugins: [createConfigPlugin({ name: "config-integration" })],
            server: { middlewareMode: true },
            appType: "custom",
        });

        try {
            const result = await server.ssrLoadModule("virtual:gtkx-config");
            expect(result["controlledProps"]).toEqual({ GtkScaleButton: { value } });
        } finally {
            await server.close();
        }
    });

    it("declares every documented configuration type exactly as its schema validates it", () => {
        type Validated = z.infer<typeof configSchema>;
        type Elements = NonNullable<Validated["elements"]>;
        type ElementEntry = NonNullable<Elements["config"]>[string];
        type Deploy = NonNullable<Validated["deploy"]>;
        type Relations = NonNullable<Deploy["relations"]>;
        type Signing = NonNullable<Deploy["signing"]>;
        type Flatpak = NonNullable<Deploy["flatpak"]>;
        type ExtraFile = Exclude<NonNullable<Deploy["extraFiles"]>[string], string>;
        expectTypeOf<Config>().toEqualTypeOf<Validated>();
        expectTypeOf<ReactCompilerOptions>().toEqualTypeOf<Exclude<NonNullable<Validated["reactCompiler"]>, boolean>>();
        expectTypeOf<ElementsOptions>().toEqualTypeOf<Elements>();
        expectTypeOf<ElementConfigOptions>().toEqualTypeOf<ElementEntry>();
        expectTypeOf<ModuleExport>().toEqualTypeOf<NonNullable<ElementEntry["component"]>>();
        expectTypeOf<ElementPropsExport>().toEqualTypeOf<NonNullable<ElementEntry["props"]>>();
        expectTypeOf<ControlledProp>().toEqualTypeOf<NonNullable<ElementEntry["controlledProps"]>[string]>();
        expectTypeOf<AgentsOptions>().toEqualTypeOf<NonNullable<Validated["agents"]>>();
        expectTypeOf<McpOptions>().toEqualTypeOf<NonNullable<Validated["mcp"]>>();
        expectTypeOf<DeprecationsOptions>().toEqualTypeOf<NonNullable<Validated["deprecations"]>>();
        expectTypeOf<FutureOptions>().toEqualTypeOf<NonNullable<Validated["future"]>>();
        expectTypeOf<ViteOptions>().toEqualTypeOf<NonNullable<Validated["vite"]>>();
        expectTypeOf<DeployOptions>().toEqualTypeOf<Deploy>();
        expectTypeOf<DeployPackageRelationOptions>().toEqualTypeOf<NonNullable<Deploy["depends"]>>();
        expectTypeOf<DeployDebPackageRelationOptions>().toEqualTypeOf<NonNullable<Relations["breaks"]>>();
        expectTypeOf<DeployRelationsOptions>().toEqualTypeOf<Relations>();
        expectTypeOf<DeployDeveloperOptions>().toEqualTypeOf<NonNullable<Deploy["developer"]>>();
        expectTypeOf<DeployScreenshotOptions>().toEqualTypeOf<NonNullable<Deploy["screenshots"]>[number]>();
        expectTypeOf<DeployReleaseOptions>().toEqualTypeOf<NonNullable<Deploy["releases"]>[number]>();
        expectTypeOf<DeployFileAssociationOptions>().toEqualTypeOf<NonNullable<Deploy["fileAssociations"]>[number]>();
        expectTypeOf<DeployDesktopActionOptions>().toEqualTypeOf<NonNullable<Deploy["desktopActions"]>[string]>();
        expectTypeOf<DeployBrandingOptions>().toEqualTypeOf<NonNullable<Deploy["branding"]>>();
        expectTypeOf<DeployExtraFileOptions>().toEqualTypeOf<ExtraFile>();
        expectTypeOf<DeployNodeOptions>().toEqualTypeOf<NonNullable<Deploy["node"]>>();
        expectTypeOf<DeployScriptsOptions>().toEqualTypeOf<NonNullable<Deploy["scripts"]>>();
        expectTypeOf<DeployToolsOptions>().toEqualTypeOf<NonNullable<Deploy["tools"]>>();
        expectTypeOf<DeployDebOptions>().toEqualTypeOf<NonNullable<Deploy["deb"]>>();
        expectTypeOf<DeployRpmOptions>().toEqualTypeOf<NonNullable<Deploy["rpm"]>>();
        expectTypeOf<DeployAppImageOptions>().toEqualTypeOf<NonNullable<Deploy["appimage"]>>();
        expectTypeOf<DeployFlatpakOptions>().toEqualTypeOf<Flatpak>();
        expectTypeOf<DeployFlatpakSourceOptions>().toEqualTypeOf<NonNullable<Flatpak["source"]>>();
        expectTypeOf<DeploySigningOptions>().toEqualTypeOf<Signing>();
        expectTypeOf<DeployDebSigningOptions>().toEqualTypeOf<NonNullable<Signing["deb"]>>();
        expectTypeOf<DeployRpmSigningOptions>().toEqualTypeOf<NonNullable<Signing["rpm"]>>();
        expectTypeOf<DeployFlatpakSigningOptions>().toEqualTypeOf<NonNullable<Signing["flatpak"]>>();
        expectTypeOf<DeployAppImageSigningOptions>().toEqualTypeOf<NonNullable<Signing["appimage"]>>();
    });
});
