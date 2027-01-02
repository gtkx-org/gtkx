import { resolveGirPath } from "@gtkx/codegen";
import { resolveGlitterDirs } from "@gtkx/config/internal";
import { downloadGlitterGir } from "@gtkx/utils";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { mo } from "gettext-parser";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
    cpSync,
    existsSync,
    globSync,
    mkdirSync,
    mkdtempDisposableSync,
    readFileSync,
    readdirSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { SourceMap, type SourceMapPayload } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { compileShared } from "./compile-shared.js";
import { invoke } from "./invoke.js";
import { createPnpmWorkspace, createProject, linkWorkspaceBindings, writeBehaviorsApp } from "./project.js";

const MAX_BUNDLE_LINE_LENGTH = 500;
const NEWER_THAN_GTK_4_20 = String.raw`4\.(?:2[1-9]|[3-9]\d)`;

const NEWER_VERSIONS = {
    "Adw-1": String.raw`1\.(?:9|\d\d)`,
    "Gdk-4.0": NEWER_THAN_GTK_4_20,
    "Gsk-4.0": NEWER_THAN_GTK_4_20,
    "Gtk-4.0": NEWER_THAN_GTK_4_20,
};

const builtModules = (root: string): string[] =>
    readdirSync(join(root, "dist"), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"))
        .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));

const readOlderGir = (library: string, newerVersions: string): string => {
    const file = resolveGirPath(undefined)
        .map((directory) => join(directory, `${library}.gir`))
        .find(existsSync);

    if (file === undefined) {
        throw new Error(`${library}.gir is not installed`);
    }

    const newerElement = new RegExp(
        String.raw`^( *)<([\w:-]+)(?=\s[^>]*\sversion="${newerVersions}")(?:[^>]*/>|[^>]*>[^]*?^\1</\2>)\n`,
        "gm",
    );

    return readFileSync(file, "utf8").replace(newerElement, "");
};

const installPackage = (
    project: ReturnType<typeof createProject>,
    name: string,
    files: Record<string, string | Buffer>,
    type: "commonjs" | "module" = "commonjs",
): void => {
    project.write(
        `node_modules/${name}/package.json`,
        JSON.stringify({ name, version: "1.0.0", type, main: "index.js" }),
    );

    for (const [path, content] of Object.entries(files)) {
        project.write(`node_modules/${name}/${path}`, content);
    }
};

const runBundle = async (root: string, outDir = "dist"): Promise<string> => {
    const { stdout } = await promisify(execFile)(process.execPath, [join(root, outDir, "bundle.mjs")], {
        timeout: 30_000,
    });

    return stdout;
};

const compileAddon = (output: string, callee: string, args: string[]): void => {
    compileShared(
        output,
        `typedef void *napi_env;
        typedef void *napi_value;
        extern int napi_create_int32(napi_env env, int value, napi_value *result);
        extern int ${callee}(void);
        napi_value napi_register_module_v1(napi_env env, napi_value exports) {
            napi_value result;
            napi_create_int32(env, ${callee}(), &result);
            return result;
        }`,
        args,
    );
};

const startWithCompileCache = async (root: string, tempDirectory: string): Promise<string> => {
    const { stdout } = await promisify(execFile)(process.execPath, [join(root, "dist/bundle.mjs")], {
        env: {
            ...process.env,
            TMPDIR: tempDirectory,
            NODE_COMPILE_CACHE: undefined,
            NODE_DISABLE_COMPILE_CACHE: undefined,
        },
        timeout: 30_000,
    });

    return stdout;
};

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("gtkx build", () => {
    it("builds a project and protects files outside the requested output directory", async () => {
        using project = createProject();
        const output = await invoke(["build", "--cwd", project.root]);
        expect(output).toContain("Build complete");
        expect(builtModules(project.root).join("\n")).toContain("hello from build");
        project.write("keep.txt", "keep");
        await expect(invoke(["build", "--cwd", project.root, "--out", "../outside"])).rejects.toThrow();
        expect(readFileSync(join(project.root, "keep.txt"), "utf8")).toBe("keep");
    });

    it("keeps the project root free of build staging while building and after a failed build, which restores the previous output", async () => {
        using project = createProject();
        using record = mkdtempDisposableSync(join(tmpdir(), "gtkx-build-root-"));
        const recordPath = join(record.path, "root.json");

        const inspectRoot = (failure: string): string =>
            `import { readdirSync, writeFileSync } from "node:fs";
            export default {
                plugins: [{
                    name: "inspect-root",
                    generateBundle() {
                        writeFileSync(${JSON.stringify(recordPath)}, JSON.stringify(readdirSync(${JSON.stringify(project.root)}).toSorted()));
                        ${failure}
                    },
                }],
            };`;

        const rootDuringBuild = (): string[] => JSON.parse(readFileSync(recordPath, "utf8")) as string[];
        await invoke(["build", "--cwd", project.root]);
        project.write("vite.config.ts", inspectRoot(""));
        await invoke(["build", "--cwd", project.root]);
        const entries = readdirSync(project.root).toSorted();
        await invoke(["build", "--cwd", project.root]);
        expect(rootDuringBuild()).toEqual(entries);
        expect(readdirSync(project.root).toSorted()).toEqual(entries);
        const previous = readFileSync(join(project.root, "dist/bundle.mjs"), "utf8");
        project.write("vite.config.ts", inspectRoot('throw new Error("generateBundle failed");'));
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        expect(rootDuringBuild()).toEqual(entries);
        expect(readdirSync(project.root).toSorted()).toEqual(entries);
        expect(readFileSync(join(project.root, "dist/bundle.mjs"), "utf8")).toBe(previous);
    });

    it("refuses to stage the previous output through a symlinked .gtkx", async () => {
        using project = createProject();
        using elsewhere = mkdtempDisposableSync(join(tmpdir(), "gtkx-build-elsewhere-"));
        await invoke(["build", "--cwd", project.root]);
        const previous = readFileSync(join(project.root, "dist/bundle.mjs"), "utf8");
        rmSync(join(project.root, ".gtkx"), { recursive: true, force: true });
        symlinkSync(elsewhere.path, join(project.root, ".gtkx"));
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        expect(readdirSync(elsewhere.path)).toEqual([]);
        expect(readFileSync(join(project.root, "dist/bundle.mjs"), "utf8")).toBe(previous);
    });

    it("reserves .gtkx, where it stages the previous output, from build output", async () => {
        using project = createProject();
        await expect(invoke(["build", "--cwd", project.root, "--out", ".gtkx"])).rejects.toThrow();
        await expect(invoke(["build", "--cwd", project.root, "--out", ".gtkx/app"])).rejects.toThrow();
        await invoke(["build", "--cwd", project.root, "--out", "app"]);
        expect(existsSync(join(project.root, ".gtkx/app"))).toBe(false);
        expect(existsSync(join(project.root, "app/bundle.mjs"))).toBe(true);
    });

    it("keeps builds out of the deploy output directory that each deployment replaces", async () => {
        using project = createProject({ deploy: { outDir: "packages" } });
        await expect(invoke(["build", "--cwd", project.root, "--out", "packages/helper"])).rejects.toThrow();
        await expect(invoke(["build", "--cwd", project.root, "--out", "packages"])).rejects.toThrow();
        await invoke(["build", "--cwd", project.root, "--out", "build/helper"]);
        expect(existsSync(join(project.root, "packages"))).toBe(false);
        expect(existsSync(join(project.root, "build/helper/bundle.mjs"))).toBe(true);
    });

    it("keeps line breaks in production bundles so an error while loading points at a readable line", async () => {
        using project = createProject();

        project.write(
            "src/index.ts",
            'import { createElement } from "react";\nprocess.stdout.write(typeof createElement);',
        );

        await invoke(["build", "--cwd", project.root]);
        const lines = builtModules(project.root).flatMap((code) => code.split("\n"));
        expect(Math.max(...lines.map((line) => line.length))).toBeLessThan(MAX_BUNDLE_LINE_LENGTH);
    });

    it("leaves development warnings out of production bundles", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.ts",
            'import * as Adw from "@gtkx/jsx/adw";\nimport * as Gtk from "@gtkx/jsx/gtk";\nimport * as GtkxReact from "@gtkx/react";\nprocess.stdout.write(String(Object.keys({ ...Adw, ...Gtk, ...GtkxReact }).length));',
        );

        await invoke(["build", "--cwd", project.root]);
        expect(builtModules(project.root).join("\n")).not.toMatch(/\bwarn(Dismissal|HiddenChildren)\b/);
    });

    it("requires the native addon by its path relative to each chunk, so bun compile can embed it", async () => {
        using project = createProject();

        project.write(
            "src/index.ts",
            'import { quit } from "@gtkx/runtime";\nprocess.stdout.write(typeof quit);\nquit();',
        );

        await invoke(["build", "--cwd", project.root]);
        const dist = join(project.root, "dist");

        const loaders = readdirSync(dist, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"))
            .map((entry) => join(entry.parentPath, entry.name))
            .filter((chunk) => readFileSync(chunk, "utf8").includes("gtkx.node"));

        const result = await promisify(execFile)(process.execPath, [join(dist, "bundle.mjs")], { timeout: 30_000 });
        expect(loaders).not.toHaveLength(0);

        for (const chunk of loaders) {
            const addon = relative(dirname(chunk), join(dist, "gtkx.node"));
            const specifier = addon.startsWith("../") ? addon : `./${addon}`;
            expect(readFileSync(chunk, "utf8")).toContain(`(import.meta.url)(${JSON.stringify(specifier)})`);
        }

        expect(result.stdout).toBe("function");
    });

    it("starts the bundle with Node's compile cache, which keeps its compiled code for the next start", async () => {
        using project = createProject();
        using temp = mkdtempDisposableSync(join(tmpdir(), "gtkx-build-compile-cache-"));

        project.write(
            "src/index.ts",
            'import { getCompileCacheDir } from "node:module";\nprocess.stdout.write(String(getCompileCacheDir()));',
        );

        await invoke(["build", "--cwd", project.root]);
        const directory = await startWithCompileCache(project.root, temp.path);
        expect(dirname(directory)).toBe(join(temp.path, "node-compile-cache"));
        expect(readdirSync(directory)).not.toHaveLength(0);
    });

    it("replaces the compiled code of the previous build when a rebuilt app starts", async () => {
        using project = createProject();
        using temp = mkdtempDisposableSync(join(tmpdir(), "gtkx-build-compile-cache-"));

        const cachedEntries = async (greeting: string): Promise<string[]> => {
            project.write("src/greeting.ts", `export const greeting = ${JSON.stringify(greeting)};`);
            await invoke(["build", "--cwd", project.root]);
            expect(await startWithCompileCache(project.root, temp.path)).toBe(greeting);

            return readdirSync(temp.path, { encoding: "utf8", recursive: true }).toSorted();
        };

        project.write(
            "src/index.ts",
            'const { greeting } = await import("./greeting.ts");\nprocess.stdout.write(greeting);',
        );

        const entries = await cachedEntries("first build");
        expect(await cachedEntries("second build")).toEqual(entries);
    });

    it.each([
        {
            name: "an app",
            entry: `import { announce } from "./names.ts";
            announce();
            await once(process.stdin, "data");
            process.stdin.destroy();
            process.stdout.write((await import("./page.ts")).page);`,
        },
        {
            name: "a worker",
            entry: `import { Worker } from "node:worker_threads";
            const worker = new Worker(new URL("./worker.ts", import.meta.url));
            await once(process.stdin, "data");
            process.stdin.destroy();
            worker.postMessage("load");`,
        },
    ])(
        "loads the lazy modules of its own build into $name that an update replaces while it runs",
        async ({ entry }) => {
            using project = createProject();
            using installed = mkdtempDisposableSync(join(tmpdir(), "gtkx-build-update-"));

            const install = async (name: string, page: string): Promise<void> => {
                project.write(
                    "src/names.ts",
                    `export const ${name} = () => ${JSON.stringify(name)};
                export const announce = () => process.stdout.write(${name}() + " started\\n");`,
                );

                project.write(
                    `src/${name}.ts`,
                    `import { ${name} } from "./names.ts";\nexport const text = ${name}();`,
                );

                project.write("src/page.ts", page);
                await invoke(["build", "--cwd", project.root]);

                for (const file of globSync("**/*", { cwd: installed.path, withFileTypes: true })) {
                    if (file.isFile()) {
                        unlinkSync(join(file.parentPath, file.name));
                    }
                }

                cpSync(join(project.root, "dist"), installed.path, { recursive: true });
            };

            project.write("src/index.ts", `import { once } from "node:events";\n${entry}`);

            project.write(
                "src/worker.ts",
                `import { once } from "node:events";
            import { parentPort } from "node:worker_threads";
            import { announce } from "./names.ts";
            announce();
            await once(parentPort, "message");
            process.stdout.write((await import("./page.ts")).page);`,
            );

            await install("first", 'export const page = (await import("./first.ts")).text;');
            const app = spawn(process.execPath, [join(installed.path, "bundle.mjs")], { timeout: 120_000 });
            const output = text(app.stdout);
            await once(app.stdout, "readable");
            await install("second", 'import { text } from "./second.ts";\nexport const page = text;');
            app.stdin.write("load\n");
            expect(await output).toBe("first started\nfirst");
        },
    );

    it("maps the stack traces of a built app to its sources and its libraries' files only with sourceMaps", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "node_modules/located-lib/package.json",
            JSON.stringify({ name: "located-lib", version: "1.0.0", type: "module", exports: "./index.js" }),
        );

        project.write(
            "node_modules/located-lib/index.js",
            'export const libraryFrame = () =>\n    new Error("library").stack.split("\\n")[1];',
        );

        project.write(
            "src/index.ts",
            [
                'const appFrame = new Error("app").stack?.split("\\n")[1];',
                'import { quit } from "@gtkx/runtime";',
                'import { libraryFrame } from "located-lib";',
                "process.stdout.write(JSON.stringify([appFrame, libraryFrame()]));",
                "quit();",
            ].join("\n"),
        );

        const frames = async (): Promise<string[]> => {
            await invoke(["build", "--cwd", project.root]);

            const { stdout } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
                timeout: 30_000,
            });

            return JSON.parse(stdout) as string[];
        };

        const maps = () =>
            readdirSync(join(project.root, "dist"), { recursive: true }).filter((file) =>
                String(file).endsWith(".map"),
            );

        expect(await frames()).toEqual([
            expect.stringContaining(join(project.root, "dist/assets/")),
            expect.stringContaining(join(project.root, "dist/assets/")),
        ]);

        expect(maps()).toEqual([]);
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");
        project.write("gtkx.config.ts", config.replace('"codegen":false', '"codegen":false,"sourceMaps":true'));

        expect(await frames()).toEqual([
            expect.stringMatching(new RegExp(`${RegExp.escape(join(project.root, "src/index.ts"))}:1:\\d+\\)?$`)),
            expect.stringMatching(
                new RegExp(`${RegExp.escape(join(project.root, "node_modules/located-lib/index.js"))}:2:\\d+\\)?$`),
            ),
        ]);
    });

    it("maps the stack traces of the locale module of @gtkx/i18n with sourceMaps", async () => {
        using project = createProject({ sourceMaps: true });
        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));
        project.write("src/index.ts", 'import { t } from "@gtkx/i18n";\nprocess.stdout.write(t("Open"));');
        await invoke(["build", "--cwd", project.root]);
        project.write("dist/gtkx-i18n.json", JSON.stringify({ localeDir: 1 }));
        const locale = realpathSync(join(project.root, "node_modules/@gtkx/i18n/dist/locale.js"));

        await expect(runBundle(project.root)).rejects.toHaveProperty(
            "stderr",
            expect.stringMatching(new RegExp(`at bundledLocaleDir \\(${RegExp.escape(locale)}:\\d+:\\d+\\)`)),
        );
    });

    it("bundles the file of a package that Node.js loads, be the package imported or required", async () => {
        using project = createProject();

        const manifests = {
            grammar: { main: "main.js", module: "module.mjs" },
            parser: { exports: { module: "./module.mjs", default: "./main.js" } },
            lexer: { module: "module.mjs" },
        };

        for (const [name, fields] of Object.entries(manifests)) {
            project.write(`node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0", ...fields }));
            project.write(`node_modules/${name}/main.js`, 'exports.file = "main";');
            project.write(`node_modules/${name}/index.js`, 'exports.file = "index";');
            project.write(`node_modules/${name}/module.mjs`, 'export default { file: "module" };');
        }

        project.write(
            "src/required.cjs",
            'exports.files = [require("grammar").file, require("parser").file, require("lexer").file];',
        );

        project.write(
            "src/index.ts",
            `import * as grammar from "grammar";
            import * as parser from "parser";
            import * as lexer from "lexer";
            import { files } from "./required.cjs";
            process.stdout.write([grammar.file, parser.file, lexer.file, ...files].join(" "));`,
        );

        await invoke(["build", "--cwd", project.root]);
        expect(await runBundle(project.root)).toBe("main main index main main index");
    });

    it("bundles the modules that a UMD module compiled by TypeScript requires", async () => {
        using project = createProject();

        const umdModule = (dependencies: string[], body: string): string =>
            `(function (factory) {
                if (typeof module === "object" && typeof module.exports === "object") {
                    var v = factory(require, exports);
                    if (v !== undefined) module.exports = v;
                }
                else if (typeof define === "function" && define.amd) {
                    define(${JSON.stringify(["require", "exports", ...dependencies])}, factory);
                }
            })(function (require, exports) {
                "use strict";
                Object.defineProperty(exports, "__esModule", { value: true });
                ${body}
            });`;

        installPackage(project, "comments", {
            "index.js": umdModule(
                ["./impl/scanner"],
                `exports.strip = void 0;
                const scanner_1 = require("./impl/scanner");
                exports.strip = (text) => (0, scanner_1.scan)(text).join("");`,
            ),
            "impl/scanner.js": umdModule(
                [],
                String.raw`exports.scan = void 0;
                exports.scan = (text) => text.split(/\/\*.*?\*\//);`,
            ),
        });

        project.write(
            "src/index.ts",
            'import { strip } from "comments";\nprocess.stdout.write(strip("[1/* one */, 2]"));',
        );

        await invoke(["build", "--cwd", project.root]);
        expect(await runBundle(project.root)).toBe("[1, 2]");
    });

    it("lists installed packages but not linked workspace packages as bundled third-party code", async () => {
        using project = createProject();

        project.write(
            "packages/studio-kit/package.json",
            JSON.stringify({
                name: "@studio/kit",
                version: "0.1.0",
                private: true,
                type: "module",
                exports: "./index.js",
            }),
        );

        project.write("packages/studio-kit/index.js", "export const kitLabel = (count) => `kit ${count}`;");
        mkdirSync(join(project.root, "node_modules/@studio"));
        symlinkSync(join(project.root, "packages/studio-kit"), join(project.root, "node_modules/@studio/kit"), "dir");

        project.write(
            "src/index.ts",
            'import { kitLabel } from "@studio/kit";\nimport { createElement } from "react";\nprocess.stdout.write(kitLabel(process.argv.length) + typeof createElement);',
        );

        await invoke(["build", "--cwd", project.root]);
        const notices = readFileSync(join(project.root, "dist/BUNDLED-NOTICES"), "utf8");
        expect(notices).toContain("react");
        expect(notices).not.toContain("@studio/kit");
    });

    it("lists the licenses that bundled packages declare in the deprecated license object and licenses array", async () => {
        using project = createProject();

        const legacyPackages = {
            format: { licenses: [{ type: "MIT", url: "http://sjs.mit-license.org" }] },
            "dual-licensed": { licenses: [{ type: "MIT" }, { type: "Apache-2.0" }] },
            "typed-license": { license: { type: "ISC", url: "https://opensource.org/licenses/ISC" } },
        };

        for (const [name, fields] of Object.entries(legacyPackages)) {
            project.write(
                `node_modules/${name}/package.json`,
                JSON.stringify({ name, version: "1.0.0", type: "module", exports: "./index.js", ...fields }),
            );

            project.write(`node_modules/${name}/index.js`, `export const label = ${JSON.stringify(name)};`);
        }

        project.write(
            "src/index.ts",
            Object.keys(legacyPackages)
                .map((name, index) => `import { label as label${String(index)} } from "${name}";`)
                .concat("process.stdout.write(label0 + label1 + label2);")
                .join("\n"),
        );

        await invoke(["build", "--cwd", project.root]);
        const notices = readFileSync(join(project.root, "dist/BUNDLED-NOTICES"), "utf8");
        expect(notices).toContain("format 1.0.0\nLicense: MIT\n");
        expect(notices).toContain("dual-licensed 1.0.0\nLicense: (MIT OR Apache-2.0)\n");
        expect(notices).toContain("typed-license 1.0.0\nLicense: ISC\n");
    });

    it("lists a package once when the folder of an entry point has a named package.json", async () => {
        using project = createProject();

        for (const [name, entryName] of [
            ["phone", "phone/min"],
            ["@studio/dial", "studio-dial-min"],
        ]) {
            project.write(
                `node_modules/${name}/package.json`,
                JSON.stringify({ name, version: "1.0.0", license: "MIT", exports: { "./min": "./min/index.js" } }),
            );

            project.write(`node_modules/${name}/min/package.json`, JSON.stringify({ name: entryName, type: "module" }));
            project.write(`node_modules/${name}/min/index.js`, `export const label = ${JSON.stringify(name)};`);
        }

        project.write(
            "src/index.ts",
            `import { label as phone } from "phone/min";
            import { label as dial } from "@studio/dial/min";
            process.stdout.write(phone + dial);`,
        );

        await invoke(["build", "--cwd", project.root]);
        const notices = readFileSync(join(project.root, "dist/BUNDLED-NOTICES"), "utf8");
        expect(notices).toContain("phone 1.0.0\nLicense: MIT\n");
        expect(notices).toContain("@studio/dial 1.0.0\nLicense: MIT\n");
        expect(notices).not.toContain("License: unknown");
        expect(notices).not.toContain("studio-dial-min");
    });

    it("builds identical output for the same project at another path", async () => {
        const build = async () => {
            using project = createProject();

            project.write(
                "src/workers/count.ts",
                'import { parentPort } from "node:worker_threads";\nparentPort?.postMessage(1);',
            );

            project.write(
                "src/index.ts",
                'import { Worker } from "node:worker_threads";\nnew Worker(new URL("./workers/count.ts", import.meta.url));',
            );

            await invoke(["build", "--cwd", project.root]);
            const dist = join(project.root, "dist");

            return new Map(
                readdirSync(dist, { recursive: true, withFileTypes: true })
                    .filter((entry) => entry.isFile())
                    .map((entry) => join(entry.parentPath, entry.name))
                    .map((path) => [
                        relative(dist, path),
                        createHash("sha256").update(readFileSync(path)).digest("hex"),
                    ]),
            );
        };

        expect(await build()).toEqual(await build());
    });

    it("keeps the project's path out of the built modules, whatever kinds of files they import", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        project.write("data/theme.css", "label { color: red; }");
        project.write("data/probe.ttf", readFileSync(new URL("fixtures/probe.ttf", import.meta.url)));

        project.write(
            "data/logo.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
        );

        project.write(
            "data/org.gtkx.example.gschema.xml",
            `<schemalist>
                <schema id="org.gtkx.example" path="/org/gtkx/example/">
                    <key name="zoom" type="i"><default>1</default></key>
                </schema>
            </schemalist>`,
        );

        project.write(
            "src/index.ts",
            `import "../data/theme.css";
            import icon from "../data/logo.svg?icon";
            import logo from "../data/logo.svg?resource";
            import family from "../data/probe.ttf?font";
            import schema from "../data/org.gtkx.example.gschema.xml";
            process.stdout.write([icon, logo, family, schema.id].join(" "));`,
        );

        await invoke(["build", "--cwd", project.root]);
        const lines = builtModules(project.root).flatMap((code) => code.split("\n"));
        expect(lines.filter((line) => line.includes(project.root))).toEqual([]);
    });

    it("leaves an existing gettext catalog alone in a project without @gtkx/i18n", async () => {
        using project = createProject();
        rmSync(join(project.root, "node_modules/@gtkx/i18n"));

        const catalog = {
            "po/LINGUAS": "it\n",
            "po/POTFILES.in": "src/main.c\n",
            "po/it.po":
                'msgid ""\nmsgstr ""\n"Language: it\\n"\n\nmsgid "Daily Goal"\nmsgstr "Obiettivo giornaliero"\n',
        };

        for (const [path, content] of Object.entries(catalog)) {
            project.write(path, content);
        }

        await invoke(["codegen", "--cwd", project.root]);
        await invoke(["build", "--cwd", project.root]);
        expect(readdirSync(join(project.root, "po")).toSorted()).toEqual(["LINGUAS", "POTFILES.in", "it.po"]);

        for (const [path, content] of Object.entries(catalog)) {
            expect(readFileSync(join(project.root, path), "utf8")).toBe(content);
        }
    });

    it("preserves match wrappers when a production bundle imports only Regex", async () => {
        using project = createProject({ codegen: true, libraries: ["GLib-2.0"] });

        project.write(
            "src/index.ts",
            `import { Regex } from "@gtkx/gi/glib";
            const regex = Regex.new("(hello)", 0, 0);
            if (regex === null) throw new Error("Could not compile regex");
            const [matched, info] = regex.match("hello", 0);
            const replaced = regex.replaceEval("hello", 0, 0, (match, result) => {
                result.append("[" + match.fetch(0) + "]");
                return true;
            });
            process.stdout.write(JSON.stringify({ matched, matches: info.fetchAll(), replaced }));`,
        );

        await invoke(["build", "--cwd", project.root]);

        const result = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            timeout: 30_000,
        });

        expect(JSON.parse(result.stdout)).toEqual({ matched: true, matches: ["hello", "hello"], replaced: "[hello]" });
    });

    it("keeps action entries working when a production bundle imports only an action group", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"] });

        project.write(
            "src/index.ts",
            `import { SimpleActionGroup } from "@gtkx/gi/gio";
            const group = new SimpleActionGroup();
            const calls: unknown[] = [];
            group.addActionEntries([
                { name: "open", parameterType: "s", activate: (_action, parameter) => calls.push(parameter?.unpack()) },
                { name: "size", state: "'large'" },
            ]);
            group.activateAction("open", group.getActionState("size"));
            process.stdout.write(JSON.stringify({ calls, actions: group.listActions().toSorted() }));`,
        );

        await invoke(["build", "--cwd", project.root]);

        const result = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            timeout: 30_000,
        });

        expect(JSON.parse(result.stdout)).toEqual({ calls: ["large"], actions: ["open", "size"] });
    });

    it.each([
        ["the system's GTK", { glitter: false }],
        ["Glitter", { glitter: true }],
        ["Glitter under future.v3LocalSymbols", { glitter: true, future: { v3LocalSymbols: true } }],
    ])(
        "opens the libraries a project lists before %s, so gtk4-layer-shell makes layer surfaces",
        async (_, options) => {
            using project = createProject({ codegen: true, libraries: ["Gtk4LayerShell-1.0"], ...options });

            project.write(
                "src/panel.ts",
                `import * as Gtk from "@gtkx/gi/gtk";
            import * as LayerShell from "@gtkx/gi/gtk4layershell";
            export const presentPanel = () => {
                const window = new Gtk.Window();
                LayerShell.initForWindow(window);
                LayerShell.setAnchor(window, LayerShell.Edge.TOP, true);
                window.present();
                const result = { isSupported: LayerShell.isSupported(), isLayerWindow: LayerShell.isLayerWindow(window) };
                window.destroy();
                return result;
            };`,
            );

            project.write(
                "src/index.ts",
                `import "@gtkx/gi/gtk";
            const { presentPanel } = await import("./panel.ts");
            process.stdout.write(JSON.stringify(presentPanel()));`,
            );

            await invoke(["build", "--cwd", project.root]);
            const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

            try {
                const { stdout } = await promisify(execFile)(
                    process.execPath,
                    [join(project.root, "dist/bundle.mjs")],
                    {
                        timeout: 30_000,
                    },
                );

                expect(JSON.parse(stdout)).toEqual({ isSupported: true, isLayerWindow: true });
            } finally {
                stopDisplay();
            }
        },
    );

    it("renders an app built from the GIR files of GTK 4.20 and libadwaita 1.8", async () => {
        using project = createProject({ codegen: true, glitter: false, girPath: ["gir"] });

        for (const [library, newerVersions] of Object.entries(NEWER_VERSIONS)) {
            project.write(`gir/${library}.gir`, readOlderGir(library, newerVersions));
        }

        project.write(
            "src/index.tsx",
            `import * as Adw from "@gtkx/gi/adw";
            import * as Gtk from "@gtkx/gi/gtk";
            import { useReducedMotion } from "@gtkx/animated";
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { GtkLabel } from "@gtkx/jsx/gtk";
            import { createRoot, quit } from "@gtkx/react";
            const report = (label: Gtk.Widget) => {
                const names = ["Sidebar" in Adw, "Svg" in Gtk];
                process.stdout.write(JSON.stringify({ names, label: (label as Gtk.Label).getLabel() }));
                quit();
            };
            const Status = () => <GtkLabel label={useReducedMotion() === null ? "No display" : "Shown"} onMap={report} />;
            createRoot().render(
                <AdwApplication>
                    <AdwApplicationWindow>
                        <Status />
                    </AdwApplicationWindow>
                </AdwApplication>,
            );`,
        );

        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(JSON.parse(await runBundle(project.root))).toEqual({ names: [false, false], label: "Shown" });
        } finally {
            stopDisplay();
        }
    });

    it.each([
        ["loads a .ui file that names a C function", false],
        ["refuses a .ui file that names a C function under future.v3LocalSymbols", true],
    ])("%s", async (_, v3LocalSymbols) => {
        using project = createProject({ future: { v3LocalSymbols } });
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.ts",
            `import { Builder } from "@gtkx/gi/gtk";
            const load = (signal: string) => {
                try {
                    const builder = new Builder();
                    builder.addFromString(\`<interface><object class="GtkWindow" id="window">\${signal}</object></interface>\`, -1);
                    return builder.getObject("window") !== null;
                } catch {
                    return false;
                }
            };
            const signal = '<signal name="activate-default" handler="gtk_window_destroy"/>';
            process.stdout.write(JSON.stringify({ plain: load(""), named: load(signal) }));`,
        );

        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(JSON.parse(await runBundle(project.root))).toEqual({ plain: true, named: !v3LocalSymbols });
        } finally {
            stopDisplay();
        }
    });

    it("writes the same files for a project in another folder", async () => {
        const settings = { codegen: true, libraries: ["Gio-2.0"], sourceMaps: true };
        using first = createProject(settings);
        using second = createProject(settings);

        const build = async ({ root, write }: ReturnType<typeof createProject>) => {
            write("src/index.ts", 'import * as Gio from "@gtkx/gi/gio";\nconsole.log(Gio.Cancellable.new());');
            await invoke(["build", "--cwd", root]);
            const files = readdirSync(join(root, "dist"), { recursive: true, withFileTypes: true });

            return files
                .filter((file) => file.isFile())
                .map((file) => join(file.parentPath, file.name))
                .map((file) => [relative(root, file), readFileSync(file, "base64")]);
        };

        expect(await build(first)).toEqual(await build(second));
    });

    it("opens the libraries that each app of a workspace lists, in its order", { timeout: 900_000 }, async () => {
        const libraries = ["Gtk4LayerShell-1.0", "GdkWayland-4.0"];

        using workspace = createPnpmWorkspace({
            panel: { applicationId: "org.gtkx.panel", libraries },
            dock: { applicationId: "org.gtkx.dock", libraries },
            notes: { applicationId: "org.gtkx.notes" },
        });

        const childEnv = () =>
            Object.fromEntries(
                Object.entries(process.env).filter(([name]) => !name.startsWith("VITEST") && name !== "NODE_ENV"),
            );

        const run = async (app: string, args: string[]) => {
            const { stdout } = await promisify(execFile)(process.execPath, args, {
                cwd: join(workspace.root, "apps", app),
                env: childEnv(),
                timeout: 180_000,
                killSignal: "SIGKILL",
            });

            return stdout;
        };

        const vitest = "node_modules/vitest/vitest.mjs";

        workspace.write(
            "apps/panel/src/panel.ts",
            `import * as Gtk from "@gtkx/gi/gtk";
            import * as LayerShell from "@gtkx/gi/gtk4layershell";
            Gtk.init();
            const window = new Gtk.Window();
            LayerShell.initForWindow(window);
            export const isLayerWindow = LayerShell.isLayerWindow(window);
            window.destroy();`,
        );

        workspace.write(
            "apps/notes/src/panel.ts",
            `import * as Gtk from "@gtkx/gi/gtk";
            import { readFileSync } from "node:fs";
            Gtk.init();
            export const isLayerWindow = readFileSync("/proc/self/maps", "utf8").includes("libgtk4-layer-shell");`,
        );

        for (const app of ["panel", "notes"]) {
            workspace.write(
                `apps/${app}/src/index.ts`,
                'import { isLayerWindow } from "./panel.ts";\nprocess.stdout.write(String(isLayerWindow));',
            );

            workspace.write(
                `apps/${app}/src/panel.test.ts`,
                `import { expect, test } from "vitest";
                import { isLayerWindow } from "./panel.ts";
                test("opens the libraries of the app", () => expect(isLayerWindow).toBe(${String(app === "panel")}));`,
            );

            workspace.write(
                `apps/${app}/vitest.config.mjs`,
                `import gtkx from "@gtkx/cli/vitest-plugin";
                export default { plugins: [gtkx()], test: { include: ["src/*.test.ts"] } };`,
            );
        }

        for (const app of ["panel", "notes", "dock"]) {
            await run(app, [workspace.cli(app), "codegen"]);
        }

        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            for (const app of ["panel", "notes"]) {
                const isLayerWindow = String(app === "panel");
                await run(app, [workspace.cli(app), "build"]);
                expect(await run(app, ["dist/bundle.mjs"])).toBe(isLayerWindow);
                expect(await run(app, ["src/index.ts"])).toBe(isLayerWindow);
                await run(app, [vitest, "run"]);

                await run("dock", [
                    join(workspace.root, "apps", app, vitest),
                    "run",
                    "--root",
                    join(workspace.root, "apps", app),
                ]);
            }
        } finally {
            stopDisplay();
        }
    });

    it("fails to start when a library the project lists is missing", async () => {
        using project = createProject({ codegen: true, libraries: ["Missing-1.0"], girPath: ["gir"] });

        project.write(
            "gir/Missing-1.0.gir",
            `<?xml version="1.0"?>
            <repository version="1.0" xmlns="http://www.gtk.org/introspection/core/1.0"
              xmlns:c="http://www.gtk.org/introspection/c/1.0">
              <include name="GLib" version="2.0"/>
              <namespace name="Missing" version="1.0" shared-library="libgtkx-missing.so.0" c:prefix="Missing">
                <function name="ping" c:identifier="missing_ping">
                  <return-value transfer-ownership="none"><type name="none"/></return-value>
                </function>
              </namespace>
            </repository>`,
        );

        project.write("src/index.ts", 'import "@gtkx/gi/glib";');
        await invoke(["build", "--cwd", project.root]);

        await expect(
            promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 }),
        ).rejects.toThrow();
    });

    it("keeps a production bundle's settings schemas readable by id, summaries included", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"] });

        project.write(
            "data/org.gtkx.example.gschema.xml",
            `<schemalist>
                <schema id="org.gtkx.example" path="/org/gtkx/example/">
                    <key name="font" type="s">
                        <default>'Monospace 12'</default>
                        <summary>Editor font</summary>
                        <description>The font used to show documents</description>
                    </key>
                </schema>
            </schemalist>`,
        );

        project.write(
            "src/index.ts",
            `import { Settings, SettingsSchemaSource } from "@gtkx/gi/gio";
            import schema from "../data/org.gtkx.example.gschema.xml";
            const key = SettingsSchemaSource.getDefault()?.lookup(schema.id, true)?.getKey("font");
            const font = new Settings({ schemaId: schema.id }).getString("font");
            process.stdout.write(JSON.stringify([font, key?.getSummary(), key?.getDescription()]));`,
        );

        await invoke(["build", "--cwd", project.root]);

        const result = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            env: { ...process.env, GSETTINGS_BACKEND: "memory" },
            timeout: 30_000,
        });

        expect(JSON.parse(result.stdout)).toEqual(["Monospace 12", "Editor font", "The font used to show documents"]);
    });

    it("finds a production bundle's settings schemas only through their imports under future.v3UntouchedEnvironment", async () => {
        using project = createProject({ future: { v3UntouchedEnvironment: true } });
        linkWorkspaceBindings(project.root);

        project.write(
            "data/org.gtkx.example.gschema.xml",
            `<schemalist>
                <schema id="org.gtkx.example" path="/org/gtkx/example/">
                    <key name="font" type="s"><default>'Monospace 12'</default></key>
                </schema>
            </schemalist>`,
        );

        project.write(
            "src/index.tsx",
            `import * as Gio from "@gtkx/gi/gio";
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot, quit, SettingsProvider, useSetting } from "@gtkx/react";
            import schema from "../data/org.gtkx.example.gschema.xml";
            const Font = () => {
                const [font] = useSetting(schema, "font");
                const report = () => {
                    const listed = Gio.SettingsSchemaSource.getDefault()?.lookup(schema.id, true) ?? null;
                    process.stdout.write(JSON.stringify([process.env.GSETTINGS_SCHEMA_DIR ?? null, listed, font]));
                    setTimeout(quit, 100);
                };
                return <AdwApplicationWindow title={font} onMap={report} />;
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <SettingsProvider schema={schema}>
                        <Font />
                    </SettingsProvider>
                </AdwApplication>
            );`,
        );

        await invoke(["build", "--cwd", project.root, "src/index.tsx"]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            const { stdout } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
                env: { ...process.env, GSETTINGS_SCHEMA_DIR: undefined, GSETTINGS_BACKEND: "memory" },
                timeout: 30_000,
            });

            expect(JSON.parse(stdout)).toEqual([null, null, "Monospace 12"]);
        } finally {
            stopDisplay();
        }
    });

    it("reads and writes a production bundle's settings without a display under future.v3UntouchedEnvironment", async () => {
        using project = createProject({ future: { v3UntouchedEnvironment: true } });
        linkWorkspaceBindings(project.root);

        project.write(
            "data/org.gtkx.example.gschema.xml",
            `<schemalist>
                <schema id="org.gtkx.example" path="/org/gtkx/example/">
                    <key name="font-size" type="i"><range min="8" max="32"/><default>11</default></key>
                </schema>
            </schemalist>`,
        );

        project.write(
            "src/zoom.ts",
            `import * as Gio from "@gtkx/gi/gio";
            import { lookupSettingsSchema, readSetting, writeSetting } from "@gtkx/react/settings";
            import schema from "../data/org.gtkx.example.gschema.xml";
            const backend = Gio.memorySettingsBackendNew();
            const settings = new Gio.Settings({ settingsSchema: lookupSettingsSchema(schema), backend });
            const { max } = schema.ranges["font-size"];
            const before = readSetting(schema, "font-size", backend);
            writeSetting(schema, "font-size", max, backend);
            process.stdout.write(JSON.stringify([before, settings.getInt("font-size")]));`,
        );

        project.write(
            "src/main.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot, quit, SettingsProvider, useSetting } from "@gtkx/react";
            import schema from "../data/org.gtkx.example.gschema.xml";
            const Window = () => {
                const [size] = useSetting(schema, "font-size");
                return <AdwApplicationWindow title={String(size)} onCloseRequest={quit} />;
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <SettingsProvider schema={schema}>
                        <Window />
                    </SettingsProvider>
                </AdwApplication>
            );`,
        );

        project.write(
            "src/index.tsx",
            `if (process.argv.includes("--zoom")) {
                await import("./zoom.js");
            } else {
                await import("./main.js");
            }`,
        );

        await invoke(["build", "--cwd", project.root, "src/index.tsx"]);

        const { stdout } = await promisify(execFile)(
            process.execPath,
            [join(project.root, "dist/bundle.mjs"), "--zoom"],
            {
                env: {
                    ...process.env,
                    DISPLAY: undefined,
                    WAYLAND_DISPLAY: undefined,
                    XDG_RUNTIME_DIR: project.root,
                    GSETTINGS_SCHEMA_DIR: undefined,
                },
                timeout: 30_000,
            },
        );

        expect(JSON.parse(stdout)).toEqual([11, 32]);
    });

    it("adds a production bundle's directory to GSETTINGS_SCHEMA_DIR once, however many modules it loads lazily or forks", async () => {
        using project = createProject();
        project.write("src/page.ts", "export const schemaDirs = process.env.GSETTINGS_SCHEMA_DIR;");
        project.write("src/child.ts", "process.send?.(process.env.GSETTINGS_SCHEMA_DIR);");

        project.write(
            "src/index.ts",
            `import { fork } from "node:child_process";
            import { once } from "node:events";
            const app = process.env.GSETTINGS_SCHEMA_DIR;
            const { schemaDirs: page } = await import("./page.ts");
            const [child] = await once(fork(new URL("./child.ts", import.meta.url)), "message");
            process.stdout.write(JSON.stringify([app, page, child]));`,
        );

        await invoke(["build", "--cwd", project.root]);
        const dist = `${realpathSync(join(project.root, "dist"))}/`;

        const run = async (schemaDirs?: string) => {
            const { stdout } = await promisify(execFile)(process.execPath, [join(dist, "bundle.mjs")], {
                env: { ...process.env, GSETTINGS_SCHEMA_DIR: schemaDirs },
                timeout: 30_000,
            });

            return JSON.parse(stdout) as string[];
        };

        expect(await run()).toEqual([dist, dist, dist]);
        const extended = `${dist}:/opt/example/schemas`;
        expect(await run("/opt/example/schemas")).toEqual([extended, extended, extended]);
    });

    it("adds a production bundle's icons and fonts to GTK once, leaving XDG_DATA_DIRS alone under future.v3UntouchedEnvironment", async () => {
        using project = createProject({ applicationIcon: "data/icons", future: { v3UntouchedEnvironment: true } });
        using installed = mkdtempDisposableSync(join(tmpdir(), "gtkx-installed-icons-"));
        linkWorkspaceBindings(project.root);

        project.write(
            "data/icons/hicolor/scalable/apps/org.gtkx.example.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
        );

        project.write("data/probe.ttf", readFileSync(new URL("fixtures/probe.ttf", import.meta.url)));

        project.write(
            "src/index.tsx",
            `import * as PangoCairo from "@gtkx/gi/pangocairo";
            import { IconTheme } from "@gtkx/gi/gtk";
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot, quit } from "@gtkx/react";
            import family from "../data/probe.ttf?font";
            const report = (window) => {
                const theme = IconTheme.getForDisplay(window.getDisplay());
                const families = PangoCairo.FontMap.getDefault().listFamilies().map((face) => face.getName());
                process.stdout.write(JSON.stringify({
                    dataDirs: process.env.XDG_DATA_DIRS ?? null,
                    icon: theme.hasIcon("org.gtkx.example"),
                    font: families.includes(family),
                    searchPath: theme.getSearchPath(),
                }));
                setTimeout(quit, 100);
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow onMap={report} />
                </AdwApplication>
            );`,
        );

        const bundledIcons = join(project.root, "dist/icons");

        const run = async (dataDirs?: string) => {
            const { stdout } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
                env: { ...process.env, XDG_DATA_DIRS: dataDirs },
                timeout: 30_000,
            });

            const report = JSON.parse(stdout) as { searchPath: string[] };

            return { ...report, searchPath: report.searchPath.filter((path) => path === bundledIcons) };
        };

        await invoke(["build", "--cwd", project.root, "src/index.tsx"]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(await run()).toEqual({ dataDirs: null, icon: true, font: true, searchPath: [bundledIcons] });
            renameSync(bundledIcons, join(installed.path, "icons"));

            expect(await run(installed.path)).toEqual({
                dataDirs: installed.path,
                icon: true,
                font: true,
                searchPath: [],
            });

            project.write(
                "gtkx.config.ts",
                readFileSync(join(project.root, "gtkx.config.ts"), "utf8").replace(
                    '"future":{"v3UntouchedEnvironment":true}',
                    '"future":{}',
                ),
            );

            await invoke(["build", "--cwd", project.root, "src/index.tsx"]);

            expect(await run(installed.path)).toEqual({
                dataDirs: `${join(project.root, "dist")}/:${installed.path}`,
                icon: true,
                font: true,
                searchPath: [bundledIcons],
            });
        } finally {
            stopDisplay();
        }
    });

    it("copies the icons that the links in an icon theme directory lead to", async () => {
        using project = createProject({ applicationIcon: "data/icons" });
        linkWorkspaceBindings(project.root);
        const icon = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>';
        project.write("data/logo.svg", icon);
        project.write("data/icons/hicolor/64x64/apps/org.gtkx.example.svg", icon);
        const theme = join(project.root, "data/icons/hicolor");
        mkdirSync(join(theme, "scalable/apps"), { recursive: true });
        symlinkSync("../../../../logo.svg", join(theme, "scalable/apps/org.gtkx.example.svg"));
        symlinkSync("64x64", join(theme, "32x32@2"));
        await invoke(["build", "--cwd", project.root]);

        for (const size of ["32x32@2", "64x64", "scalable"]) {
            const copy = join(project.root, "dist/icons/hicolor", size, "apps/org.gtkx.example.svg");
            expect(readFileSync(copy, "utf8")).toBe(icon);
        }
    });

    it("bundles the GSettings schemas of component libraries and packages them with the application's own", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const app = join(project.root, "workspace/apps/recipes");

        const schema = (id: string, summary: string, attributes = "") =>
            `<schemalist>
                <schema id="${id}" path="/${id.replaceAll(".", "/")}/"${attributes}>
                    <key name="shown" type="b"><default>true</default><summary>${summary}</summary></key>
                </schema>
            </schemalist>`;

        const library = (name: string) =>
            JSON.stringify({
                name,
                type: "module",
                exports: "./src/index.js",
                peerDependencies: { "@gtkx/react": "*" },
            });

        const writeConfig = (flatpak: Record<string, unknown>) =>
            project.write(
                "workspace/apps/recipes/gtkx.config.ts",
                `export default ${JSON.stringify({
                    applicationId: "org.gtkx.example",
                    applicationIcon: "icon.svg",
                    codegen: false,
                    agents: { reference: false, rules: false },
                    deploy: {
                        name: "Recipes",
                        summary: "Packages the schemas of component libraries",
                        categories: ["Utility"],
                        description: [
                            "An example application that renders components from a workspace package and from an installed one.",
                        ],
                        homepage: "https://gtkx.dev",
                        releases: [{ version: "1.0.0", date: "2026-10-30" }],
                        contentRating: {},
                        developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                        license: "MIT",
                        node: { source: "host" },
                        flatpak,
                    },
                })};`,
            );

        writeConfig({});

        project.write(
            "workspace/apps/recipes/package.json",
            JSON.stringify({
                name: "recipes",
                version: "1.0.0",
                type: "module",
                dependencies: { "@studio/ui": "*", "example-density": "1.0.0" },
            }),
        );

        project.write("workspace/apps/recipes/LICENSE", "MIT License\n");

        project.write(
            "workspace/apps/recipes/icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
        );

        project.write(
            "workspace/apps/recipes/data/org.gtkx.example.gschema.xml",
            schema("org.gtkx.example", "App", ' extends="org.example.density.page"'),
        );

        project.write(
            "workspace/apps/recipes/src/index.ts",
            `import { SettingsSchemaSource } from "@gtkx/gi/gio";
            import { lookupSettingsSchema } from "@gtkx/react/settings";
            import ui from "@studio/ui";
            import density from "example-density";
            import app from "../data/org.gtkx.example.gschema.xml";
            const schemas = [app, ui, density];
            const sources = [lookupSettingsSchema, ({ id }) => SettingsSchemaSource.getDefault()?.lookup(id, true)];
            const summaries = sources.map((find) => schemas.map((schema) => find(schema)?.getKey("shown").getSummary()));
            process.stdout.write(JSON.stringify(summaries));`,
        );

        project.write("workspace/packages/ui/package.json", library("@studio/ui"));

        project.write(
            "workspace/packages/ui/src/index.js",
            'export { default } from "../data/org.studio.ui.gschema.xml";',
        );

        project.write("workspace/packages/ui/data/org.studio.ui.gschema.xml", schema("org.studio.ui", "Workspace"));
        project.write("workspace/node_modules/example-density/package.json", library("example-density"));

        project.write(
            "workspace/node_modules/example-density/src/index.js",
            'export { default } from "./density.gschema.xml";',
        );

        project.write(
            "workspace/node_modules/example-density/src/density.gschema.xml",
            schema("org.example.density", "Installed").replace(
                "</schemalist>",
                '<schema id="org.example.density.page"><key name="zoom" type="i"><default>1</default></key></schema></schemalist>',
            ),
        );

        mkdirSync(join(project.root, "workspace/node_modules/@studio"), { recursive: true });
        symlinkSync("../../packages/ui", join(project.root, "workspace/node_modules/@studio/ui"), "dir");
        await invoke(["build", "--cwd", app]);

        const summaries = async (bundle: string): Promise<unknown> => {
            const { stdout } = await promisify(execFile)(process.execPath, [bundle], {
                env: { ...process.env, GSETTINGS_BACKEND: "memory" },
                timeout: 30_000,
            });

            return JSON.parse(stdout);
        };

        const expected = ["App", "Workspace", "Installed"];
        expect(await summaries(join(app, "dist/bundle.mjs"))).toEqual([expected, expected]);
        expect(existsSync(join(project.root, "workspace/packages/ui/data/org.studio.ui.gschema.d.xml.ts"))).toBe(true);

        const deploy = (...targets: string[]) =>
            invoke(["deploy", "--cwd", app, "--skip-build", "--print-manifests", "--target", targets.join(",")]);

        await deploy("appimage", "deb", "flatpak", "rpm");
        const build = join(app, "build", process.arch);

        const packagedFiles = [
            "density.gschema.xml",
            "gschemas.compiled",
            "org.gtkx.example.gschema.xml",
            "org.studio.ui.gschema.xml",
        ];

        for (const packager of ["deb", "rpm"]) {
            const manifest = parse(readFileSync(join(build, "targets", packager, "nfpm.yaml"), "utf8")) as {
                contents: { dst: string }[];
            };

            const schemaFiles = manifest.contents
                .map((content) => content.dst)
                .filter((path) => /\/gschemas\.compiled$|\.gschema\.xml$/.test(path));

            expect(schemaFiles.toSorted()).toEqual(packagedFiles.map((name) => `/usr/lib/recipes/${name}`));
        }

        expect(await summaries(join(build, "stage/lib/recipes/bundle.mjs"))).toEqual([expected, expected]);

        writeConfig({
            mode: "source",
            source: { url: "https://example.org/recipes.git", commit: "0".repeat(40) },
        });

        project.write("workspace/apps/recipes/package-lock.json", '{ "lockfileVersion": 3, "packages": {} }');
        await deploy("flatpak");

        const flatpak = parse(readFileSync(join(build, "targets/flatpak/org.gtkx.example.yml"), "utf8")) as {
            modules: { "build-commands": string[] }[];
        };

        const schemaCommands = flatpak.modules
            .at(-1)
            ?.["build-commands"].filter((command) => /\.gschema\.xml|glib-compile-schemas/.test(command));

        const installed = join(project.root, "installed");
        mkdirSync(join(installed, "lib/recipes"), { recursive: true });

        for (const command of schemaCommands ?? []) {
            await promisify(execFile)("sh", ["-c", command], {
                cwd: app,
                env: { ...process.env, FLATPAK_DEST: installed },
            });
        }

        expect(readdirSync(join(installed, "lib/recipes")).toSorted()).toEqual(packagedFiles);
    });

    it("names the program after the application when a library parses options while the app loads", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0", "Gst-1.0"] });

        project.write(
            "src/player.ts",
            `import * as Gst from "@gtkx/gi/gst";
            export const isInitialized = Gst.isInitialized();`,
        );

        project.write(
            "src/index.ts",
            `import { isInitialized } from "./player.js";
            import { Application } from "@gtkx/gi/gio";
            if (!isInitialized) throw new Error("GStreamer is not initialized");
            new Application({ applicationId: "org.gtkx.example" }).run(["example", ...process.argv.slice(2)]);`,
        );

        await invoke(["build", "--cwd", project.root]);

        const result = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs"), "--help"], {
            timeout: 30_000,
        });

        expect(result.stdout).toMatch(/^Usage:\n {2}example \[/);
    });

    it("sets and reads back the timestamps and offsets of a GStreamer buffer, at construction and after", async () => {
        using project = createProject({ codegen: true, libraries: ["Gst-1.0"] });

        project.write(
            "src/index.ts",
            `import * as Gst from "@gtkx/gi/gst";
            const read = (buffer: Gst.Buffer) =>
                [buffer.pts, buffer.dts, buffer.duration, buffer.offset, buffer.offsetEnd].map(String);
            const built = new Gst.Buffer({ pts: 1n, dts: 2n, duration: 3n, offset: 4n, offsetEnd: 5n });
            const assigned = Gst.Buffer.new();
            assigned.pts = 10n;
            assigned.dts = 20n;
            assigned.duration = 30n;
            assigned.offset = 40n;
            assigned.offsetEnd = 50n;
            process.stdout.write(JSON.stringify({ built: read(built), assigned: read(assigned) }));`,
        );

        await invoke(["build", "--cwd", project.root]);

        const result = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            timeout: 30_000,
        });

        expect(JSON.parse(result.stdout)).toEqual({
            built: ["1", "2", "3", "4", "5"],
            assigned: ["10", "20", "30", "40", "50"],
        });
    });

    it("sets the program name and locale before an app's modules run, but leaves a helper's main thread to its GTKX worker", async () => {
        using project = createProject({ codegen: true, libraries: ["GLib-2.0"] });
        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));

        project.write(
            "src/probe.ts",
            `import { dgettext, getPrgname } from "@gtkx/gi/glib";
            import { t } from "@gtkx/i18n";
            export const probe = [getPrgname(), dgettext("org.gtkx.example", "Hello, {{name}}!")];
            export const translate = () => t("Hello, {{name}}!", { name: "Ada" });`,
        );

        project.write(
            "src/index.ts",
            `#!/usr/bin/env node
            import { probe, translate } from "./probe.ts";
            process.stdout.write(JSON.stringify([...probe, translate()]));`,
        );

        project.write(
            "src/cli/owner.ts",
            `import { pathGetBasename } from "@gtkx/gi/glib";
            import { quit } from "@gtkx/runtime";
            import { parentPort } from "node:worker_threads";
            const name = pathGetBasename("/photos/beach.png");
            quit();
            parentPort?.postMessage(name);`,
        );

        project.write(
            "src/cli/helper.ts",
            `import { Worker } from "node:worker_threads";
            const worker = new Worker(new URL("./owner.ts", import.meta.url));
            worker.once("message", (name) => {
                process.stdout.write(name);
                void worker.terminate();
            });`,
        );

        const run = (bundle: string) =>
            promisify(execFile)(process.execPath, [join(project.root, bundle)], {
                env: { ...process.env, LANG: "fr_FR.UTF-8", LC_ALL: "fr_FR.UTF-8", LANGUAGE: "fr" },
                timeout: 30_000,
            });

        await invoke(["build", "--cwd", project.root]);
        await invoke(["build", "src/cli/helper.ts", "--out", "dist-helper", "--cwd", project.root]);

        expect(JSON.parse((await run("dist/bundle.mjs")).stdout)).toEqual([
            "example",
            "Bonjour, {{name}} !",
            "Bonjour, Ada !",
        ]);

        expect((await run("dist-helper/bundle.mjs")).stdout).toBe("beach.png");
    });

    it.each([
        ["the installed Glitter", { glitter: true }],
        ["the downloaded Glitter", { future: { v3UseGlitter: true } }],
    ])("runs an app, its workers and its forked children on %s, which its output has", async (_, options) => {
        const fileModes = (dir: string) =>
            readdirSync(dir, { recursive: true, encoding: "utf8" })
                .toSorted()
                .map((path) => [path, statSync(join(dir, path)).mode]);

        const config = { libraries: ["GtkSource-5"], ...options };
        using project = createProject(config);
        using moved = mkdtempDisposableSync(join(tmpdir(), "gtkx-build-glitter-"));
        linkWorkspaceBindings(project.root);

        project.write(
            "src/libraries.ts",
            `import * as Adw from "@gtkx/gi/adw";
            import { readFileSync } from "node:fs";
            Adw.getMajorVersion();
            const maps = readFileSync("/proc/self/maps", "utf8");
            export const libraries = [
                ...new Set(maps.match(/\\/\\S*lib(?:gtk-4|adwaita-1|gtksourceview-5)\\.so\\S*/g)),
            ].sort();`,
        );

        project.write("src/child.ts", 'import { libraries } from "./libraries.ts";\nprocess.send?.(libraries);');

        project.write(
            "src/owner.ts",
            `import { quit } from "@gtkx/runtime";
            import { parentPort } from "node:worker_threads";
            import { libraries } from "./libraries.ts";
            quit();
            parentPort?.postMessage(libraries);`,
        );

        project.write(
            "src/helper.ts",
            `import { Worker } from "node:worker_threads";
            const worker = new Worker(new URL("./owner.ts", import.meta.url));
            worker.once("message", (libraries) => {
                process.send?.(libraries);
                void worker.terminate();
            });`,
        );

        project.write(
            "src/index.ts",
            `import { fork } from "node:child_process";
            import { once } from "node:events";
            import { libraries } from "./libraries.ts";
            const [child] = await once(fork(new URL("./child.ts", import.meta.url)), "message");
            const [worker] = await once(fork(new URL("./helper.ts", import.meta.url)), "message");
            process.stdout.write(JSON.stringify({ app: libraries, child, worker }));`,
        );

        await invoke(["build", "--cwd", project.root]);
        const dist = join(realpathSync(moved.path), "dist");
        renameSync(join(project.root, "dist"), dist);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            const { stdout } = await promisify(execFile)(process.execPath, [join(dist, "bundle.mjs")], {
                timeout: 30_000,
            });

            const libraries = ["libadwaita-1.so.0", "libgtk-4.so.1", "libgtksourceview-5.so.0"].map((name) =>
                join(dist, "glitter/lib", name),
            );

            expect(JSON.parse(stdout)).toEqual({ app: libraries, child: libraries, worker: libraries });
        } finally {
            stopDisplay();
        }

        const [glitter = ""] = await resolveGlitterDirs(config, project.root, process.arch);
        expect(fileModes(join(dist, "glitter"))).toEqual(fileModes(glitter));
    });

    it("ships the native addon and Glitter only with a bundle that loads GTKX, be it only in a lazy module or a worker", async () => {
        using project = createProject({ glitter: true });
        linkWorkspaceBindings(project.root);

        project.write(
            "src/user.ts",
            `import { getUserName } from "@gtkx/gi/glib";
            import { quit } from "@gtkx/runtime";
            export const user = typeof getUserName();
            quit();`,
        );

        project.write(
            "src/report.ts",
            `if (process.env.NODE_ENV !== "production") {
                await import("./user.ts");
            }
            process.stdout.write("report");`,
        );

        project.write("src/lazy.ts", 'const { user } = await import("./user.ts");\nprocess.stdout.write(user);');

        project.write(
            "src/owner.ts",
            'import { parentPort } from "node:worker_threads";\nimport { user } from "./user.ts";\nparentPort?.postMessage(user);',
        );

        project.write(
            "src/threaded.ts",
            `import { once } from "node:events";
            import { Worker } from "node:worker_threads";
            const worker = new Worker(new URL("./owner.ts", import.meta.url));
            const [user] = await once(worker, "message");
            process.stdout.write(user);
            await worker.terminate();`,
        );

        const build = async (name: string) => {
            const outDir = `dist-${name}`;
            await invoke(["build", "--cwd", project.root, `src/${name}.ts`, "--out", outDir]);

            return {
                stdout: await runBundle(project.root, outDir),
                shipped: ["gtkx.node", "glitter"].filter((path) => existsSync(join(project.root, outDir, path))),
            };
        };

        expect(await build("report")).toEqual({ stdout: "report", shipped: [] });
        expect(readFileSync(join(project.root, "dist-report/BUNDLED-NOTICES"), "utf8")).not.toContain("gtkx.node");
        expect(await build("lazy")).toEqual({ stdout: "string", shipped: ["gtkx.node", "glitter"] });
        expect(await build("threaded")).toEqual({ stdout: "string", shipped: ["gtkx.node", "glitter"] });
    });

    it("generates bindings from an installed Glitter and leaves its libraries there under GTKX_GLITTER_PREFIX", async () => {
        using prefix = mkdtempDisposableSync(join(tmpdir(), "gtkx-glitter-prefix-"));
        const girDir = join(prefix.path, "share/gir-1.0");
        cpSync(await downloadGlitterGir(), girDir, { recursive: true });

        writeFileSync(
            join(girDir, "Installed-1.0.gir"),
            `<repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
                xmlns:c="http://www.gtk.org/introspection/c/1.0">
                <namespace name="Installed" version="1.0" shared-library="libglib-2.0.so.0">
                    <constant name="ANSWER" value="42" c:type="INSTALLED_ANSWER"><type name="gint" c:type="gint"/></constant>
                </namespace>
            </repository>`,
        );

        vi.stubEnv("GTKX_GLITTER_PREFIX", prefix.path);

        using project = createProject({
            codegen: true,
            libraries: ["Installed-1.0"],
            future: { v3UseGlitter: true },
        });

        project.write(
            "src/index.ts",
            `import { ANSWER } from "@gtkx/gi/installed";
            import { getUserName } from "@gtkx/gi/glib";
            process.stdout.write(` +
                "`${String(ANSWER)} ${typeof getUserName()}`" +
                `);`,
        );

        const output = await invoke(["build", "--cwd", project.root]);
        expect(await runBundle(project.root, "dist")).toBe("42 string");
        expect(existsSync(join(project.root, "dist/glitter"))).toBe(false);
        expect(output).not.toContain("@gtkx/glitter");
    });

    it("bundles the entries of child processes started with fork from a URL or its file path", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        project.write("src/greeting.ts", 'export const greeting = "helper ran";');

        project.write(
            "src/helper.ts",
            'import { greeting } from "./greeting.ts";\nprocess.send?.(`${process.argv[2]}: ${greeting}`);',
        );

        project.write(
            "src/basename.ts",
            'import { pathGetBasename } from "@gtkx/gi/glib";\nprocess.send?.(pathGetBasename("/photos/beach.png"));',
        );

        project.write(
            "src/index.ts",
            `import * as childProcess from "node:child_process";
            import { once } from "node:events";
            import { fileURLToPath } from "node:url";
            const reply = async (child: childProcess.ChildProcess) => String((await once(child, "message"))[0]);
            const replies = await Promise.all([
                reply(childProcess.fork(new URL("./helper.ts", import.meta.url), ["url"])),
                reply(childProcess.fork(fileURLToPath(new URL("./helper.ts", import.meta.url)), ["path"])),
                reply(childProcess.fork(new URL("./basename.ts", import.meta.url))),
            ]);
            process.stdout.write(JSON.stringify(replies));`,
        );

        await invoke(["build", "--cwd", project.root]);

        const result = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            timeout: 30_000,
        });

        expect(JSON.parse(result.stdout)).toEqual(["url: helper ran", "path: helper ran", "beach.png"]);
    });

    it("leaves a suggested plural translation out of a catalog without a plural rule, and rejects an accepted one", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "ar\n");

        project.write(
            "po/ar.po",
            `msgid ""
msgstr ""
"Project-Id-Version: example\\n"
"PO-Revision-Date: 2026-08-26 00:00+0000\\n"
"Last-Translator: GTKX Test Suite\\n"
"Language-Team: Arabic\\n"
"Language: ar\\n"
"MIME-Version: 1.0\\n"
"Content-Type: text/plain; charset=UTF-8\\n"
"Content-Transfer-Encoding: 8bit\\n"
"Plural-Forms: nplurals=INTEGER; plural=EXPRESSION;\\n"

msgid "Delete file"
msgstr "حذف الملف"

#, fuzzy
msgid "Delete {{count}} file"
msgid_plural "Delete {{count}} files"
msgstr[0] "حذف الملف"
msgstr[1] "حذف الملف"
`,
        );

        project.write(
            "src/index.ts",
            `import { t } from "@gtkx/i18n";
            t("Delete file");
            t("Delete {{count}} file", { count: 2, defaultValue_one: "Delete {{count}} file", defaultValue_other: "Delete {{count}} files" });`,
        );

        await invoke(["build", "--cwd", project.root]);
        const catalogPath = join(project.root, "dist/locale/ar/LC_MESSAGES/org.gtkx.example.mo");
        const { translations } = mo.parse(readFileSync(catalogPath));
        expect(Object.keys(translations[""] ?? {})).toEqual(["", "Delete file"]);
        const catalog = readFileSync(join(project.root, "po/ar.po"), "utf8");
        project.write("po/ar.po", catalog.replace("#, fuzzy\n", ""));
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
    });

    it("compiles and binds the catalogs of installed and linked packages that declare a translation domain", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "Charts",
                summary: "Shows a library's translations",
                categories: ["Utility"],
                description: ["An application whose chart libraries ship their own translations."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                dependencies: { "example-charts": "1.0.0", "linked-charts": "*", "other-charts": "1.0.0" },
            }),
        );

        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));

        const library = (directory: string, name: string, domain: string, translation: string) => {
            project.write(
                `${directory}/package.json`,
                JSON.stringify({
                    name,
                    version: "1.0.0",
                    type: "module",
                    exports: "./index.js",
                    gtkx: { translationDomain: domain },
                    peerDependencies: { "@gtkx/i18n": "*" },
                }),
            );

            project.write(`${directory}/po/LINGUAS`, "fr\n");

            project.write(
                `${directory}/po/fr.po`,
                [
                    'msgid ""',
                    'msgstr ""',
                    '"Language: fr\\n"',
                    '"Content-Type: text/plain; charset=UTF-8\\n"',
                    '"Plural-Forms: nplurals=2; plural=(n > 1);\\n"',
                    "",
                    'msgid "Chart of {{name}}"',
                    `msgstr "${translation} {{name}}"`,
                    "",
                    'msgid "{{count}} point"',
                    'msgid_plural "{{count}} points"',
                    'msgstr[0] "{{count}} valeur"',
                    'msgstr[1] "{{count}} valeurs"',
                    "",
                ].join("\n"),
            );

            project.write(
                `${directory}/index.js`,
                `import { t } from "@gtkx/i18n";
                export const describe = (name, count) => [
                    t("Chart of {{name}}", { ns: "${domain}", name }),
                    t("{{count}} point", { ns: "${domain}", count, defaultValue_one: "{{count}} point", defaultValue_other: "{{count}} points" }),
                ];`,
            );
        };

        library("node_modules/example-charts", "example-charts", "example-charts", "Diagramme de");
        library("node_modules/other-charts", "other-charts", "example-charts", "Graphique de");
        library("packages/charts", "linked-charts", "linked-charts", "Courbe de");
        symlinkSync("../packages/charts", join(project.root, "node_modules/linked-charts"), "dir");

        project.write(
            "src/index.ts",
            `import { t } from "@gtkx/i18n";
            import { describe } from "example-charts";
            import { describe as describeLinked } from "linked-charts";
            process.stdout.write(JSON.stringify([
                t("Hello, {{name}}!", { name: "Ada" }),
                ...describe("visits", 3),
                ...describeLinked("signups", 1),
            ]));`,
        );

        const run = async (bundle: string) => {
            const { stdout } = await promisify(execFile)(process.execPath, [bundle], {
                env: { ...process.env, LANG: "fr_FR.UTF-8", LC_ALL: "fr_FR.UTF-8", LANGUAGE: "fr" },
                timeout: 30_000,
            });

            return stdout;
        };

        const translated = ["Bonjour, Ada !", "Diagramme de visits", "3 valeurs", "Courbe de signups", "1 valeur"];

        const catalogs = [
            "org.gtkx.example.example-charts.mo",
            "org.gtkx.example.linked-charts.mo",
            "org.gtkx.example.mo",
        ];

        const output = await invoke(["build", "--cwd", project.root]);
        await invoke(["deploy", "--cwd", project.root, "--skip-build", "--print-manifests", "--target", "deb"]);
        expect(JSON.parse(await run(join(project.root, "dist/bundle.mjs")))).toEqual(translated);
        expect(readdirSync(join(project.root, "dist/locale/fr/LC_MESSAGES")).toSorted()).toEqual(catalogs);
        expect(readFileSync(join(project.root, "po/org.gtkx.example.pot"), "utf8")).not.toContain("Chart of");
        expect(output).toContain("other-charts@1.0.0");
        expect(output).toContain("example-charts@1.0.0");
        const stage = join(project.root, "build", process.arch, "stage");
        expect(readdirSync(join(stage, "share/locale/fr/LC_MESSAGES")).toSorted()).toEqual(catalogs);
        const [binary = ""] = readdirSync(join(stage, "lib"));
        expect(JSON.parse(await run(join(stage, "lib", binary, "bundle.mjs")))).toEqual(translated);
    });

    it("translates an app and a library that each have their own copy of @gtkx/i18n", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const i18n = join(project.root, "node_modules/example-charts/node_modules/@gtkx/i18n");
        const installed = realpathSync(join(project.root, "node_modules/@gtkx/i18n"));

        for (const entry of ["package.json", "dist"]) {
            cpSync(join(installed, entry), join(i18n, entry), { recursive: true });
        }

        for (const name of ["@gtkx/config", "@gtkx/runtime", "i18next", "react-i18next"]) {
            mkdirSync(dirname(join(i18n, "node_modules", name)), { recursive: true });
            symlinkSync(realpathSync(join(installed, "node_modules", name)), join(i18n, "node_modules", name), "dir");
        }

        installPackage(
            project,
            "example-charts",
            {
                "index.js": `import { t } from "@gtkx/i18n";
                export const greet = (name) => t("Hello, {{name}}!", { name });`,
            },
            "module",
        );

        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));

        project.write(
            "src/index.ts",
            `import { t } from "@gtkx/i18n";
            import { greet } from "example-charts";
            process.stdout.write(JSON.stringify([t("Hello, {{name}}!", { name: "Ada" }), greet("Grace")]));`,
        );

        await invoke(["build", "--cwd", project.root]);
        vi.stubEnv("LANG", "fr_FR.UTF-8");
        vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
        vi.stubEnv("LANGUAGE", "fr");
        expect(JSON.parse(await runBundle(project.root))).toEqual(["Bonjour, Ada !", "Bonjour, Grace !"]);
    });

    it("warns once about a class a production bundle dropped, unless the app references it", async () => {
        const buildEnumRow = async (itemCheck: string) => {
            const project = createProject();
            linkWorkspaceBindings(project.root);

            project.write(
                "src/index.tsx",
                `import * as Adw from "@gtkx/gi/adw";
                import * as GObject from "@gtkx/gi/gobject";
                import * as Gtk from "@gtkx/gi/gtk";
                import { AdwApplication, AdwApplicationWindow, AdwComboRow, AdwEnumListModel } from "@gtkx/jsx/adw";
                import { GtkListBox } from "@gtkx/jsx/gtk";
                import { createRoot } from "@gtkx/react";
                const name = Gtk.ClosureExpression.new(GObject.TYPE_STRING, (item: GObject.Object) => ${itemCheck}, null);
                createRoot().render(
                    <AdwApplication applicationId="org.gtkx.droppedclass">
                        <AdwApplicationWindow>
                            <GtkListBox>
                                <AdwComboRow
                                    title="Easing"
                                    model={<AdwEnumListModel enumType={Adw.Easing.__type__} />}
                                    expression={name}
                                    onMap={() => setTimeout(() => process.exit(0), 100)}
                                />
                            </GtkListBox>
                        </AdwApplicationWindow>
                    </AdwApplication>
                );`,
            );

            await invoke(["build", "--cwd", project.root]);

            return project;
        };

        using dropped = await buildEnumRow(`item.constructor.name`);
        using referenced = await buildEnumRow(`item instanceof Adw.EnumListItem ? item.getName() : ""`);

        const warnings = async (root: string) => {
            const { stderr } = await promisify(execFile)(process.execPath, [join(root, "dist/bundle.mjs")], {
                timeout: 30_000,
            });

            return stderr.split("\n").filter((line) => line.includes("Adw.EnumListItem"));
        };

        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(await warnings(dropped.root)).toHaveLength(1);
            expect(await warnings(referenced.root)).toHaveLength(0);
        } finally {
            stopDisplay();
        }
    });

    it("warns once about the item classes a production bundle dropped from a list item factory and useListModelItems", async () => {
        const buildList = async (factory: string, itemLabel: string, easingItems: string) => {
            const project = createProject();
            linkWorkspaceBindings(project.root);

            project.write(
                "src/index.tsx",
                `import { ListItemFactory } from "@gtkx/components";
                import * as Adw from "@gtkx/gi/adw";
                import * as Gtk from "@gtkx/gi/gtk";
                import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
                import { GtkBox, GtkLabel, GtkListView, GtkNoSelection, GtkStringList } from "@gtkx/jsx/gtk";
                import { createRoot, useListModelItems } from "@gtkx/react";
                import { useState } from "react";
                const Easings = () => {
                    const [easings] = useState(() => Adw.EnumListModel.new(Adw.Easing.__type__));
                    return <GtkLabel label={String(${easingItems}.length)} />;
                };
                createRoot().render(
                    <AdwApplication applicationId="org.gtkx.droppeditemclass">
                        <AdwApplicationWindow>
                            <GtkBox>
                                <Easings />
                                <GtkListView
                                    model={<GtkNoSelection model={<GtkStringList strings={["One"]} />} />}
                                    factory={
                                        <${factory}
                                            renderItem={({ item }) => (
                                                <GtkLabel
                                                    label={${itemLabel}}
                                                    onMap={(self) => {
                                                        process.stdout.write(self.getLabel());
                                                        setTimeout(() => process.exit(0), 100);
                                                    }}
                                                />
                                            )}
                                        />
                                    }
                                />
                            </GtkBox>
                        </AdwApplicationWindow>
                    </AdwApplication>
                );`,
            );

            await invoke(["build", "--cwd", project.root]);

            return project;
        };

        using dropped = await buildList(
            "ListItemFactory<Gtk.StringObject>",
            `"getString" in item ? item.getString() : "dropped"`,
            "useListModelItems<Adw.EnumListItem>(easings)",
        );

        using referenced = await buildList(
            "ListItemFactory itemClass={Gtk.StringObject}",
            "item.getString()",
            "useListModelItems(easings, Adw.EnumListItem)",
        );

        const render = async (root: string) => {
            const { stdout, stderr } = await promisify(execFile)(process.execPath, [join(root, "dist/bundle.mjs")], {
                timeout: 30_000,
            });

            const warnings = (name: string) => stderr.split("\n").filter((line) => line.includes(name)).length;

            return { label: stdout, items: warnings("Gtk.StringObject"), easings: warnings("Adw.EnumListItem") };
        };

        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(await render(dropped.root)).toEqual({ label: "dropped", items: 1, easings: 1 });
            expect(await render(referenced.root)).toEqual({ label: "One", items: 0, easings: 0 });
        } finally {
            stopDisplay();
        }
    });

    it("does not warn that a production bundle dropped a subclass of the class an app reads a value as", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        const pixel =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

        project.write(
            "src/index.ts",
            `import * as Gdk from "@gtkx/gi/gdk";
            import * as GLib from "@gtkx/gi/glib";
            import * as Gtk from "@gtkx/gi/gtk";
            Gtk.init();
            const png = new GLib.Bytes(Buffer.from("${pixel}", "base64"));
            const clipboard = Gdk.Display.getDefault()?.getClipboard();
            clipboard?.setContent(Gdk.ContentProvider.newForBytes("image/png", png));
            const type = process.argv[2] === "class" ? Gdk.Texture : Gdk.Texture.prototype.__type__;
            const texture = await clipboard?.readValueAsync(type, GLib.PRIORITY_DEFAULT) as Gdk.Texture;
            process.stdout.write(String(texture.getWidth()));
            process.exit(0);`,
        );

        await invoke(["build", "--cwd", project.root]);

        const read = async (type: string) => {
            const { stdout, stderr } = await promisify(execFile)(
                process.execPath,
                [join(project.root, "dist/bundle.mjs"), type],
                { timeout: 30_000 },
            );

            return { width: stdout, hasWarning: stderr.includes("Gdk.MemoryTexture") };
        };

        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(await read("class")).toEqual({ width: "1", hasWarning: false });
            expect(await read("gtype")).toEqual({ width: "1", hasWarning: false });
        } finally {
            stopDisplay();
        }
    });

    it("keeps the classes and interfaces a production bundle's interfaces require", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.ts",
            `import * as Gio from "@gtkx/gi/gio";
            const stream = new Gio.SimpleIOStream({
                inputStream: new Gio.MemoryInputStream(),
                outputStream: Gio.MemoryOutputStream.newResizable(),
            });
            const socket = Gio.Socket.new(Gio.SocketFamily.IPV4, Gio.SocketType.DATAGRAM, Gio.SocketProtocol.UDP);
            const connection = Gio.TlsClientConnection.new(stream, null);
            const datagrams = Gio.DtlsClientConnection.new(socket, null);
            process.stdout.write(JSON.stringify([typeof connection.handshakeAsync, typeof datagrams.handshakeAsync]));`,
        );

        await invoke(["build", "--cwd", project.root]);

        const { stdout } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            timeout: 30_000,
        });

        expect(JSON.parse(stdout)).toEqual(["function", "function"]);
    });

    it("warns once about each class and interface a production bundle dropped from the namespaces an app loads", async () => {
        using project = createProject({ codegen: true, libraries: ["Probe-1.0"], girPath: ["gir"] });

        project.write(
            "gir/Probe-1.0.gir",
            `<?xml version="1.0"?>
            <repository version="1.0" xmlns="http://www.gtk.org/introspection/core/1.0"
              xmlns:c="http://www.gtk.org/introspection/c/1.0">
              <include name="Gio" version="2.0"/>
              <namespace name="Probe" version="1.0" shared-library="libgio-2.0.so.0" c:prefix="Probe">
                <function name="client" c:identifier="g_socket_client_new">
                  <return-value transfer-ownership="full"><type name="GObject.Object" c:type="GObject*"/></return-value>
                </function>
                <function name="address" c:identifier="g_inet_socket_address_new_from_string">
                  <return-value transfer-ownership="full"><type name="GObject.Object" c:type="GObject*"/></return-value>
                  <parameters>
                    <parameter name="address"><type name="utf8" c:type="const char*"/></parameter>
                    <parameter name="port"><type name="guint" c:type="guint"/></parameter>
                  </parameters>
                </function>
                <function name="any" c:identifier="g_inet_address_new_any">
                  <return-value transfer-ownership="full"><type name="GObject.Object" c:type="GObject*"/></return-value>
                  <parameters>
                    <parameter name="family"><type name="Gio.SocketFamily" c:type="GSocketFamily"/></parameter>
                  </parameters>
                </function>
              </namespace>
            </repository>`,
        );

        const run = async (imports: string, uses: string) => {
            project.write(
                "src/index.ts",
                `import * as GObject from "@gtkx/gi/gobject";
                import * as Probe from "@gtkx/gi/probe";
                ${imports}
                const read = (object: GObject.Object, name: string) =>
                    GObject.getProperty(object, GObject.undeclared(name)) as GObject.Object;
                const resolvers = [Probe.client(), Probe.client()].map((client) => read(client, "proxy-resolver"));
                const address = read(Probe.address("127.0.0.1", 80), "address");
                ${uses}
                process.stdout.write(JSON.stringify(["lookup" in resolvers[0], "getIsLoopback" in address]));`,
            );

            await invoke(["build", "--cwd", project.root]);

            const { stdout, stderr } = await promisify(execFile)(
                process.execPath,
                [join(project.root, "dist/bundle.mjs")],
                { timeout: 30_000 },
            );

            const warnings = ["Gio.ProxyResolver", "Gio.InetAddress"].map(
                (name) => stderr.split("\n").filter((line) => line.includes(`dropped ${name}`)).length,
            );

            return { members: JSON.parse(stdout) as boolean[], warnings };
        };

        expect(await run("", "")).toEqual({ members: [false, false], warnings: [0, 0] });
        expect(await run('import "@gtkx/gi/gio";', "")).toEqual({ members: [false, false], warnings: [1, 1] });

        expect(
            await run(
                'import * as Gio from "@gtkx/gi/gio";',
                "if (!(resolvers[0] instanceof Gio.ProxyResolver && address instanceof Gio.InetAddress)) process.exit(1);",
            ),
        ).toEqual({ members: [true, true], warnings: [0, 0] });
    });

    it("prints no dropped class warning for the windows that GTK opens for its dialogs", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.tsx",
            `import * as Gio from "@gtkx/gi/gio";
            import * as Gtk from "@gtkx/gi/gtk";
            import { GtkApplication, GtkApplicationWindow } from "@gtkx/jsx/gtk";
            import { createRoot, quit } from "@gtkx/react";
            import { setTimeout as sleep } from "node:timers/promises";
            const open = async (window: Gtk.Window) => {
                const cancellable = new Gio.Cancellable();
                const dialog = new Gtk.AlertDialog({ buttons: ["Cancel", "Delete"], defaultButton: 1 });
                const chosen = dialog.choose(window, cancellable).catch(() => {});
                process.stdout.write(String(Gtk.Window.listToplevels().length));
                cancellable.cancel();
                await chosen;
                for (let round = 0; round < 10; round++) {
                    await sleep(20);
                    globalThis.gc?.();
                }
                quit();
            };
            createRoot().render(
                <GtkApplication applicationId="org.gtkx.dialogwindow">
                    <GtkApplicationWindow onMap={(window) => void open(window)} />
                </GtkApplication>
            );`,
        );

        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            const { stdout, stderr } = await promisify(execFile)(
                process.execPath,
                ["--expose-gc", join(project.root, "dist/bundle.mjs")],
                { timeout: 30_000 },
            );

            expect(stdout).toBe("2");
            expect(stderr).not.toContain("Gtk.MessageDialog");
        } finally {
            stopDisplay();
        }
    });

    it("gives the closures of a production bundle the classes their signatures declare", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        project.write("source.txt", "GTKX");

        project.write(
            "src/index.ts",
            `import * as Gio from "@gtkx/gi/gio";
            const file = (name: string) => Gio.File.newForPath(${JSON.stringify(project.root)} + "/" + name);
            const source = file("source.txt");
            const progress: string[] = [];
            const pending = setInterval(() => {}, 1000);
            const copied = await new Promise<boolean>((resolve) => {
                source.copyAsync(
                    file("copy.txt"),
                    Gio.FileCopyFlags.NONE,
                    0,
                    null,
                    (current, total) => progress.push(typeof current, typeof total),
                    (_source, result) => resolve(source.copyFinish(result)),
                );
            });
            clearInterval(pending);
            const moved = await file("copy.txt").moveAsync(file("moved.txt"), Gio.FileCopyFlags.NONE, 0);
            process.stdout.write(JSON.stringify({ copied, moved, progress: [...new Set(progress)] }));`,
        );

        await invoke(["build", "--cwd", project.root]);

        const result = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            timeout: 30_000,
        });

        expect(JSON.parse(result.stdout)).toEqual({ copied: true, moved: true, progress: ["bigint"] });
        expect(result.stderr).toBe("");
    });

    it("tears a column view over a JavaScript list model down while JavaScript runs when the app quits", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.tsx",
            `import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Gtk from "@gtkx/gi/gtk";
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { GtkColumnView, GtkColumnViewColumn, GtkSignalListItemFactory } from "@gtkx/jsx/gtk";
            import { createRoot, quit } from "@gtkx/react";
            import { registerClass } from "@gtkx/runtime";
            import { useMemo } from "react";
            class NamesBase extends GObject.Object implements Gio.ListModelImpl {
                names = ["Ada", "Grace", "Linus", "Margaret", "Barbara"].map((name) => Gtk.StringObject.new(name));
                vfuncGetItemType(): bigint {
                    return Gtk.StringObject.__type__;
                }
                vfuncGetNItems(): number {
                    return this.names.length;
                }
                vfuncGetItem(position: number): GObject.Object | null {
                    return this.names[position] ?? null;
                }
                vfuncDispose(): void {
                    process.stdout.write("model disposed");
                }
            }
            const Names = registerClass(NamesBase, { typeName: "ExampleNames", implements: [Gio.ListModel] });
            const names = new Names();
            const views = new Set<Gtk.ColumnView>();
            const People = () => {
                const model = useMemo(() => Gtk.NoSelection.new(names), []);
                return (
                    <AdwApplicationWindow onMap={() => setTimeout(quit, 300)}>
                        <GtkColumnView ref={(view) => void (view && views.add(view))} model={model}>
                            <GtkColumnViewColumn
                                title="Name"
                                factory={
                                    <GtkSignalListItemFactory
                                        onSetup={(cell) => (cell as Gtk.ColumnViewCell).setChild(new Gtk.Label())}
                                        onBind={(cell) => {
                                            const { child, item } = cell as Gtk.ColumnViewCell;
                                            (child as Gtk.Label).label = (item as Gtk.StringObject).string;
                                        }}
                                    />
                                }
                            />
                        </GtkColumnView>
                    </AdwApplicationWindow>
                );
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.listmodelexit">
                    <People />
                </AdwApplication>
            );`,
        );

        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            const { stdout, stderr } = await promisify(execFile)(
                process.execPath,
                [join(project.root, "dist/bundle.mjs")],
                { timeout: 30_000 },
            );

            expect(stderr).not.toContain("still has children left");
            expect(stdout).toBe("model disposed");
        } finally {
            stopDisplay();
        }
    });

    it("quits after a render React discards placed a popover in a text view", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { GtkLabel, GtkPopover, GtkTextView } from "@gtkx/jsx/gtk";
            import { createRoot, quit } from "@gtkx/react";
            import { Suspense, use } from "react";
            const pending = new Promise<never>(() => undefined);
            const Suspended = () => use(pending);
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.discardedpopover">
                    <AdwApplicationWindow onMap={() => setTimeout(quit, 300)}>
                        <Suspense fallback={<GtkLabel label="Loading" />}>
                            <GtkTextView>
                                <GtkPopover />
                            </GtkTextView>
                            <Suspended />
                        </Suspense>
                    </AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            const { stderr } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
                timeout: 30_000,
                killSignal: "SIGKILL",
            });

            expect(stderr).not.toContain("is not a child of");
        } finally {
            stopDisplay();
        }
    });

    it("unmounts open menus and drop-downs whose models are elements without GTK warnings", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.tsx",
            `import * as Gtk from "@gtkx/gi/gtk";
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { GMenu } from "@gtkx/jsx/gio";
            import { GtkBox, GtkDropDown, GtkMenuButton, GtkPopoverMenu, GtkStringList } from "@gtkx/jsx/gtk";
            import { createRoot, quit } from "@gtkx/react";
            import { useEffect, useState } from "react";
            const items = [{ section: [{ label: "Open", action: "win.open" }] }];
            const Menus = () => {
                const [step, setStep] = useState(0);
                const next = () => setTimeout(() => setStep((current) => current + 1), 300);
                useEffect(() => {
                    if (step === 3) {
                        setTimeout(quit, 300);
                    }
                }, [step]);
                return (
                    <GtkBox>
                        {step === 0 && <GtkPopoverMenu menuModel={<GMenu items={items} />} visible onMap={next} />}
                        {step === 1 && (
                            <GtkMenuButton
                                label="Menu"
                                menuModel={<GMenu items={items} />}
                                onMap={(button: Gtk.MenuButton) => {
                                    button.popup();
                                    next();
                                }}
                            />
                        )}
                        {step === 2 && (
                            <GtkDropDown
                                model={<GtkStringList strings={["alpha", "bravo"]} />}
                                onMap={(dropDown: Gtk.DropDown) => {
                                    dropDown.activate();
                                    next();
                                }}
                            />
                        )}
                    </GtkBox>
                );
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.menuunmount">
                    <AdwApplicationWindow>
                        <Menus />
                    </AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            const { stderr } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
                timeout: 30_000,
            });

            expect(stderr).not.toMatch(/WARNING|CRITICAL/);
        } finally {
            stopDisplay();
        }
    });

    it("registers element behaviors from a module the entry imports before @gtkx/react", async () => {
        using project = createProject({ elements: { behaviors: "./src/elements.ts" } });
        writeBehaviorsApp(project, "(labels) => { process.stdout.write(labels); setTimeout(quit, 100); }");
        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            const { stdout } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
                timeout: 30_000,
            });

            expect(stdout).toBe("Mon,Tue");
        } finally {
            stopDisplay();
        }
    });

    it("registers element behaviors from the module that also creates the root", async () => {
        using project = createProject({ elements: { behaviors: "./src/elements.ts" } });
        writeBehaviorsApp(project, "(labels) => { process.stdout.write(labels); setTimeout(quit, 100); }");
        const app = readFileSync(join(project.root, "src/index.tsx"), "utf8");

        project.write(
            "src/main.tsx",
            `export { plotElements } from "./plot.tsx";
            ${app.replace("createRoot().render(", "export const start = () => createRoot().render(")}`,
        );

        project.write("src/index.tsx", 'const { start } = await import("./main.tsx");\nstart();');

        project.write(
            "src/elements.ts",
            `import { mergeElementConfigs } from "@gtkx/react/config";
            import { plotElements } from "./main.tsx";
            export default mergeElementConfigs(plotElements);`,
        );

        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(await runBundle(project.root)).toBe("Mon,Tue");
        } finally {
            stopDisplay();
        }
    });

    it("loads the behaviors module with the app and not with a command that needs no display", async () => {
        using project = createProject({ elements: { behaviors: "./src/elements.ts" } });
        writeBehaviorsApp(project, "(labels) => { process.stdout.write(labels); setTimeout(quit, 100); }");
        renameSync(join(project.root, "src/index.tsx"), join(project.root, "src/main.tsx"));

        project.write(
            "src/index.tsx",
            `if (process.argv.includes("--list")) {
                process.stdout.write("No tasks");
            } else {
                await import("./main.js");
            }`,
        );

        await invoke(["build", "--cwd", project.root]);
        const bundle = join(project.root, "dist/bundle.mjs");

        const command = await promisify(execFile)(process.execPath, [bundle, "--list"], {
            env: {
                ...process.env,
                DISPLAY: undefined,
                WAYLAND_DISPLAY: undefined,
                XDG_RUNTIME_DIR: project.root,
            },
            timeout: 30_000,
        });

        expect(command.stdout).toBe("No tasks");
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(await runBundle(project.root)).toBe("Mon,Tue");
        } finally {
            stopDisplay();
        }
    });

    it("renders the component configured for a type, whose module renders generated elements, in generated and registered elements", async () => {
        const component = { module: "./src/with-note.tsx", export: "withNote" };
        using project = createProject({ codegen: true, elements: { config: { GtkBox: { component } } } });

        project.write(
            "src/with-note.tsx",
            `import { type GtkBoxProps, GtkLabel } from "@gtkx/jsx/gtk";
            import type { ReactNode } from "react";
            export const withNote = (Component: (props: GtkBoxProps) => ReactNode) =>
                ({ children, ...props }: GtkBoxProps) => (
                    <Component {...props}>
                        {children}
                        <GtkLabel label="Note" />
                    </Component>
                );`,
        );

        project.write(
            "src/index.tsx",
            `import * as Gtk from "@gtkx/gi/gtk";
            import { GtkApplication, GtkApplicationWindow, GtkBox, type GtkBoxProps } from "@gtkx/jsx/gtk";
            import { createElementComponent, createRoot, quit } from "@gtkx/react";
            import { registerClass } from "@gtkx/runtime";
            import { useEffect, useRef } from "react";
            const Shelf = registerClass(class extends Gtk.Box {}, { typeName: "ExampleShelf" });
            const ShelfElement = createElementComponent<GtkBoxProps<InstanceType<typeof Shelf>>>("ExampleShelf", Shelf);
            const note = (box: Gtk.Box | null) => {
                const child = box?.getLastChild();
                return child instanceof Gtk.Label ? child.getLabel() : null;
            };
            const Content = () => {
                const box = useRef<Gtk.Box>(null);
                const shelf = useRef<InstanceType<typeof Shelf>>(null);
                useEffect(() => {
                    process.stdout.write(JSON.stringify([note(box.current), note(shelf.current)]));
                    setTimeout(quit, 100);
                }, []);
                return <GtkBox ref={box}><ShelfElement ref={shelf} /></GtkBox>;
            };
            createRoot().render(
                <GtkApplication>
                    <GtkApplicationWindow><Content /></GtkApplicationWindow>
                </GtkApplication>,
            );`,
        );

        await invoke(["build", "--cwd", project.root, "src/index.tsx"]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            const { stdout } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
                timeout: 30_000,
            });

            expect(JSON.parse(stdout)).toEqual(["Note", "Note"]);
        } finally {
            stopDisplay();
        }
    });

    it("compiles a registered class with declared properties and keeps fields without a value, as tsc does", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.tsx",
            `import * as GObject from "@gtkx/gi/gobject";
            import { registerClass } from "@gtkx/runtime";
            class TaggedBase extends GObject.Object {
                declare tag: string;
                note?: string;
            }
            const Tagged = registerClass(TaggedBase, {
                typeName: "ExampleCompiledTagged",
                properties: { tag: GObject.paramSpecString("tag", null, null, "", GObject.ParamFlags.READWRITE) },
            });
            const tagged = new Tagged();
            let notified = 0;
            tagged.connect("notify::tag", () => notified++);
            tagged.tag = "volume";
            export const Tag = () => <>{tagged.tag}</>;
            const ownFields = ["tag", "note"].filter((name) => Object.hasOwn(tagged, name));
            process.stdout.write(JSON.stringify({ notified, ownFields }));`,
        );

        await invoke(["build", "--cwd", project.root, "src/index.tsx"]);

        const { stdout } = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            timeout: 30_000,
        });

        expect(JSON.parse(stdout)).toEqual({ notified: 1, ownFields: ["note"] });
    });

    it("compiles a component in a module that uses decorators", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.tsx",
            `const upperCase = (method: () => string, _context: ClassMethodDecoratorContext) =>
                function (this: Greeter) {
                    return method.call(this).toUpperCase();
                };
            const trimmed = (_target: unknown, _context: ClassAccessorDecoratorContext) => ({
                init: (value: string) => value.trim(),
            });
            class Greeter {
                @trimmed accessor name = " builder ";
                @upperCase greet() {
                    return "hello " + this.name;
                }
            }
            const greeter = new Greeter();
            export const Greeting = () => <>{greeter.greet()}</>;
            process.stdout.write(greeter.greet());`,
        );

        await invoke(["build", "--cwd", project.root, "src/index.tsx"]);
        expect(await runBundle(project.root)).toBe("HELLO BUILDER");
    });

    it("fails a build that imports bindings the store lacks", async () => {
        using project = createProject({ codegen: true, libraries: ["GLib-2.0"] });

        project.write(
            "src/index.ts",
            `import { LanguageManager } from "@gtkx/gi/gtksource";
            LanguageManager.getDefault();`,
        );

        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
    });

    it("ships a native addon that dependencies require as one file, also when the app imports it with ?url", async () => {
        using project = createProject();

        project.write(
            "node_modules/@studio/hash-linux/package.json",
            JSON.stringify({ name: "@studio/hash-linux", version: "1.0.0", main: "hash.node" }),
        );

        compileAddon(join(project.root, "node_modules/@studio/hash-linux/hash.node"), "getpid", []);
        installPackage(project, "@studio/hash", { "index.js": 'exports.load = () => require("@studio/hash-linux");' });

        installPackage(
            project,
            "@studio/digest",
            {
                "index.js": `import { createRequire } from "node:module";
                    const require = createRequire(import.meta.url);
                    let digest = null;
                    try {
                        digest = require("../hash-linux/hash.node");
                    } catch {}
                    export { digest };`,
            },
            "module",
        );

        project.write(
            "src/index.ts",
            `import { digest } from "@studio/digest";
            import { load } from "@studio/hash";
            import addonPath from "@studio/hash-linux/hash.node?url";
            import { createRequire } from "node:module";
            const own = createRequire(import.meta.url)(addonPath);
            process.stdout.write([digest, load(), own].map((pid) => pid === process.pid).join());`,
        );

        await invoke(["build", "--cwd", project.root]);
        const shipped = readdirSync(join(project.root, "dist"), { encoding: "utf8", recursive: true });
        rmSync(join(project.root, "node_modules/@studio"), { recursive: true });
        expect(shipped.filter((path) => path.endsWith(".node"))).toHaveLength(1);
        expect(await runBundle(project.root)).toBe("true,true,true");
    });

    it("bundles the files that an ES module of a dependency requires through createRequire", async () => {
        using project = createProject();
        installPackage(project, "@studio/fonts", { "index.js": 'exports.font = "Cantarell";' });

        installPackage(
            project,
            "@studio/report",
            {
                "index.js": `import module, { createRequire } from "node:module";
                    import { fileURLToPath } from "node:url";
                    const { version } = createRequire(import.meta.url)("./package.json");
                    const require = createRequire(fileURLToPath(import.meta.url));
                    const load = module.createRequire(import.meta.filename);
                    const tools = { require };
                    export const render = (name) => {
                        const { rows } = require("./dist/tables.cjs");
                        const { font } = load("@studio/fonts");
                        const { sep } = tools.require("node:path");
                        return [name, version, rows, font, sep, typeof require("node:os").EOL].join(" ");
                    };`,
                "dist/tables.cjs": 'exports.rows = require("./rows.json").length;',
                "dist/rows.json": "[1, 2, 3]",
            },
            "module",
        );

        project.write(
            "src/index.ts",
            'import { render } from "@studio/report";\nprocess.stdout.write(render("sales"));',
        );

        await invoke(["build", "--cwd", project.root]);
        rmSync(join(project.root, "node_modules/@studio"), { recursive: true });
        expect(await runBundle(project.root)).toBe("sales 1.0.0 3 Cantarell / string");
    });

    it("suggests a ?url import that resolves when the app's own code loads a native addon", async () => {
        using project = createProject();

        project.write(
            "node_modules/@studio/store/package.json",
            JSON.stringify({ name: "@studio/store", version: "1.0.0", exports: { ".": "./index.js" } }),
        );

        project.write(
            "node_modules/@studio/store-linux/package.json",
            JSON.stringify({ name: "@studio/store-linux", version: "1.0.0", main: "store.node" }),
        );

        for (const addon of ["store/prebuilds/linux.node", "store-linux/store.node"]) {
            project.write(`node_modules/@studio/${addon}`, Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
        }

        const createRequire = 'import { createRequire } from "node:module";\ncreateRequire(import.meta.url)';

        for (const [path, code] of [
            ["load.ts", `${createRequire}("../node_modules/@studio/store/prebuilds/linux.node");`],
            ["load.ts", `${createRequire}("@studio/store-linux");`],
            ["load.cjs", 'require("../node_modules/@studio/store/prebuilds/linux.node");'],
        ] as const) {
            project.write(`src/${path}`, code);
            project.write("src/index.ts", `import "./${path}";`);
            const failure = await invoke(["build", "--cwd", project.root]).catch(String);
            const [suggested] = /"[^"]+\?url"/.exec(failure) ?? [];
            project.write("src/index.ts", `import addonPath from ${suggested};\nprocess.stdout.write(addonPath);`);
            await invoke(["build", "--cwd", project.root]);
            expect(existsSync(await runBundle(project.root))).toBe(true);
        }
    });

    it("draws a linked library that has its own bindings with the app's, and refuses its own GTKX", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const library = join(project.root, "gauges");

        for (const name of ["runtime", "gi", "jsx"]) {
            cpSync(
                realpathSync(join(project.root, "node_modules/@gtkx", name)),
                join(library, "node_modules/@gtkx", name),
                {
                    recursive: true,
                    filter: (path) => !path.endsWith("/node_modules"),
                },
            );
        }

        project.write("gauges/package.json", JSON.stringify({ name: "gauges", type: "module", exports: "./index.js" }));

        project.write(
            "gauges/index.js",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            import { createElement } from "react";
            export const Gauge = ({ value, ...props }) => createElement(GtkLabel, { ...props, label: value + " %" });`,
        );

        symlinkSync("../gauges", join(project.root, "node_modules/gauges"), "dir");

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot, quit } from "@gtkx/react";
            import { Gauge } from "gauges";
            const report = (label) => {
                process.stdout.write(label.label);
                setTimeout(quit, 100);
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow>
                        <Gauge value={42} ref={(label) => void (label && report(label))} />
                    </AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            expect(await runBundle(project.root)).toBe("42 %");
        } finally {
            stopDisplay();
        }

        project.write("gauges/index.js", 'export { quit as Gauge } from "@gtkx/runtime";');
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
    });

    it("ships the shared libraries an addon imported with ?url finds relative to itself, where it looks for them", async () => {
        using project = createProject();
        const manifest = (name: string) => JSON.stringify({ name, version: "1.0.0", license: "MIT" });
        const libraries = join(project.root, "node_modules/@studio/codec-libs-linux/lib");
        project.write("node_modules/@studio/codec-libs-linux/package.json", manifest("@studio/codec-libs-linux"));
        project.write("node_modules/@studio/codec-linux/package.json", manifest("@studio/codec-linux"));
        compileShared(join(libraries, "libstudio-base.so.1"), "int base_level(void) { return 40; }");

        compileShared(
            join(libraries, "libstudio-codec.so.2"),
            "extern int base_level(void);\nint codec_level(void) { return base_level() + 2; }",
            [`-L${libraries}`, "-l:libstudio-base.so.1"],
        );

        compileAddon(join(project.root, "node_modules/@studio/codec-linux/lib/codec.node"), "codec_level", [
            `-L${libraries}`,
            "-l:libstudio-codec.so.2",
            `-Wl,-rpath-link,${libraries}`,
            "-Wl,--disable-new-dtags,-rpath,$ORIGIN/../../codec-libs-linux/lib",
        ]);

        const vendor = join(project.root, "vendor");
        compileShared(join(vendor, "libstudio-tone.so"), "int tone_level(void) { return 7; }");

        compileAddon(join(vendor, "tone.node"), "tone_level", [
            `-L${vendor}`,
            "-l:libstudio-tone.so",
            "-Wl,--enable-new-dtags,-rpath,${ORIGIN}",
        ]);

        project.write(
            "src/index.ts",
            `import { createRequire } from "node:module";
            import codecPath from "../node_modules/@studio/codec-linux/lib/codec.node?url";
            import tonePath from "../vendor/tone.node?url";
            const require = createRequire(import.meta.url);
            process.stdout.write([require(codecPath), require(tonePath)].join());`,
        );

        await invoke(["build", "--cwd", project.root]);
        const notices = readFileSync(join(project.root, "dist/BUNDLED-NOTICES"), "utf8");
        mkdirSync(join(project.root, "installed"));
        renameSync(join(project.root, "dist"), join(project.root, "installed/app"));
        rmSync(join(project.root, "node_modules/@studio"), { recursive: true });
        rmSync(vendor, { recursive: true });
        expect(await runBundle(project.root, "installed/app")).toBe("42,7");
        expect(notices).toContain("@studio/codec-linux");
        expect(notices).toContain("@studio/codec-libs-linux");
    });

    it("fails a build whose CommonJS code loads a package left out of the bundle, but not one that handles a missing package", async () => {
        using project = createProject();

        project.write(
            "vite.config.ts",
            'export default { build: { rolldownOptions: { external: ["@studio/cpu"] } } };',
        );

        project.write(
            "node_modules/@studio/cpu/package.json",
            JSON.stringify({ name: "@studio/cpu", main: "index.js" }),
        );

        project.write("node_modules/@studio/cpu/index.js", "module.exports = () => 8;");
        project.write("src/index.ts", 'import "./start.cjs";\nvoid import("./cpu.cjs");');
        project.write("src/start.cjs", 'process.stdout.write("start");');

        project.write(
            "src/cpu.cjs",
            'let cores = () => 1;\ntry {\n    cores = require("@studio/missing");\n} catch {}\nprocess.stdout.write(String(cores()));',
        );

        await invoke(["build", "--cwd", project.root]);
        project.write("src/cpu.cjs", 'process.stdout.write(String(require("@studio/cpu")()));');
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        project.write("src/cpu.cjs", 'process.stdout.write(require.resolve("@studio/cpu"));');
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
    });

    it("fails a build that loads a package with a require function another module creates", async () => {
        using project = createProject();

        project.write(
            "src/require.ts",
            'import { createRequire } from "node:module";\nexport const load = createRequire(import.meta.url);',
        );

        project.write(
            "src/index.ts",
            'import { load } from "./require.js";\nprocess.stdout.write(typeof load("node:os"));',
        );

        await invoke(["build", "--cwd", project.root]);

        project.write(
            "src/index.ts",
            'import { load } from "./require.js";\nprocess.stdout.write(typeof load("@studio/cpu"));',
        );

        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
    });

    it("fails a build whose own code loads a file beside its module that the build does not emit", async () => {
        using project = createProject();
        project.write("src/task.ts", "export {};");
        project.write("src/index.ts", 'process.stdout.write(new URL("./task.ts", import.meta.url).href);');
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();

        project.write(
            "src/index.ts",
            'import { Worker } from "node:worker_threads";\nvoid new Worker(new URL("./task.ts", import.meta.url)).terminate();',
        );

        await invoke(["build", "--cwd", project.root]);
    });

    it("warns about the files a dependency loads by a constant path or by one it builds at run time", async () => {
        using project = createProject();

        installPackage(project, "@studio/pool", {
            "index.js": `const node_path_1 = require("node:path");
                exports.workerPath = () => (0, node_path_1.resolve)(__dirname, "worker.js");`,
            "worker.js": "",
        });

        installPackage(project, "@studio/dates", {
            "index.js": `exports.monthName = (locale) => {
                    var aliasedRequire;
                    try {
                        aliasedRequire = require;
                        return aliasedRequire("./locales/" + locale);
                    } catch {
                        return "December";
                    }
                };`,
            "locales/fr.js": 'module.exports = "décembre";',
        });

        installPackage(
            project,
            "@studio/themes",
            {
                "index.js": `import { dirname, join } from "node:path";
                    import { fileURLToPath } from "node:url";
                    const here = dirname(fileURLToPath(import.meta.url));
                    export const loadTheme = (name) => import(join(here, name));`,
            },
            "module",
        );

        project.write(
            "src/index.ts",
            `import { monthName } from "@studio/dates";
            import { workerPath } from "@studio/pool";
            import { loadTheme } from "@studio/themes";
            process.stdout.write([typeof workerPath, typeof loadTheme, monthName("fr")].join(" "));`,
        );

        const output = await invoke(["build", "--cwd", project.root]);

        for (const file of ["pool/worker.js", "dates/index.js", "themes/index.js"]) {
            expect(output).toContain(`node_modules/@studio/${file}`);
        }

        expect(await runBundle(project.root)).toBe("function function December");
    });

    it("ships the files a dependency loads by a constant URL, without a warning", async () => {
        using project = createProject();

        installPackage(
            project,
            "@studio/engine",
            {
                "index.js": `import { existsSync, readFileSync } from "node:fs";
                    export const directory = new URL(".", import.meta.url).href;
                    export const hasCache = existsSync(new URL("./cache.json", import.meta.url));
                    export const engine = readFileSync(new URL("engine.wasm", import.meta.url), "utf8");
                    export const loadPlugin = () => import(new URL("./plugin.js", import.meta.url).href);`,
                "engine.wasm": "engine",
                "plugin.js": 'import { basename } from "node:path";\nexport const name = basename("/plugins/blur");',
            },
            "module",
        );

        project.write(
            "src/index.ts",
            `import { directory, engine, hasCache, loadPlugin } from "@studio/engine";
            const { name } = await loadPlugin();
            process.stdout.write([directory.startsWith("file:"), engine, hasCache, name].join(" "));`,
        );

        const output = await invoke(["build", "--cwd", project.root]);
        expect(output).not.toContain("node_modules/@studio/engine");
        rmSync(join(project.root, "node_modules/@studio"), { recursive: true });
        expect(await runBundle(project.root)).toBe("true engine false blur");
    });

    it("warns about a script that a dependency loads by a constant URL when a copy of the script would fail", async () => {
        using project = createProject();

        installPackage(
            project,
            "@studio/tasks",
            {
                "index.js": `export const urls = [
                        new URL("./resize.js", import.meta.url),
                        new URL("./rotate.cjs", import.meta.url),
                        new URL("./blur.js", import.meta.url),
                        new URL("./template.js", import.meta.url),
                    ];`,
                "resize.js": 'export { size } from "./size.js";',
                "size.js": "export const size = 1;",
                "rotate.cjs": 'module.exports = require("./angle.cjs");',
                "angle.cjs": "module.exports = 90;",
                "blur.js": `import { readFileSync } from "node:fs";
                    export const kernel = readFileSync(new URL("./kernel.bin", import.meta.url));`,
                "kernel.bin": "kernel",
                "template.js": "export const name = {{ name }};",
            },
            "module",
        );

        project.write(
            "src/index.ts",
            'import { urls } from "@studio/tasks";\nprocess.stdout.write(String(urls.length));',
        );

        const output = await invoke(["build", "--cwd", project.root]);

        for (const file of ["resize.js", "rotate.cjs", "blur.js", "template.js"]) {
            expect(output).toContain(`node_modules/@studio/tasks/${file}`);
        }

        expect(await runBundle(project.root)).toBe("4");
    });

    it("leaves a module that a try block looks for out of the build with a warning", async () => {
        using project = createProject();

        installPackage(
            project,
            "@studio/tracing",
            {
                "index.js": `import { createRequire } from "node:module";
                    const probe = () => {
                        try {
                            return createRequire(import.meta.url)("@studio/exporter");
                        } catch {
                            return "no exporter";
                        }
                    };
                    export const exporter = probe();`,
            },
            "module",
        );

        installPackage(project, "@studio/codec", { "index.js": 'module.exports = require("@studio/codec-tables");' });

        installPackage(project, "@studio/socket", {
            "index.js": `exports.found = [];
                try {
                    exports.found = ["masking"].map(() => require("@studio/masking"));
                } catch {}
                try {
                    exports.found.push(require("@studio/codec"));
                } catch {}`,
        });

        project.write("src/greeting.ts", 'export const greeting = "hello";');

        project.write(
            "src/index.ts",
            `import { found } from "@studio/socket";
            import { exporter } from "@studio/tracing";
            import { createRequire } from "node:module";
            let compiler = "no compiler";
            try {
                compiler = createRequire(import.meta.url).resolve("@studio/compiler");
            } catch {}
            let plugin = "no plugin";
            try {
                plugin = String(await import("@studio/plugin"));
            } catch {}
            const { greeting } = await import("./greeting.js");
            process.stdout.write([greeting, exporter, compiler, plugin, found.length].join(", "));`,
        );

        const output = await invoke(["build", "--cwd", project.root]);

        for (const name of ["exporter", "compiler", "plugin", "masking", "codec-tables"]) {
            expect(output).toContain(`@studio/${name}`);
        }

        expect(await runBundle(project.root)).toBe("hello, no exporter, no compiler, no plugin, 0");

        project.write(
            "src/index.ts",
            `import { createRequire } from "node:module";
            process.stdout.write(createRequire(import.meta.url).resolve("@studio/compiler"));`,
        );

        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
    });

    it("runs a dependency without the native addon that it loads in a try block until the addon is installed", async () => {
        using project = createProject();

        installPackage(project, "@studio/ssh", {
            "index.js": `let mode = "native";
                try {
                    require("@studio/cpu");
                } catch (error) {
                    mode = error.code;
                }
                exports.mode = mode;`,
        });

        installPackage(project, "@studio/cpu", { "index.js": 'module.exports = require("./build/Release/cpu.node");' });
        project.write("src/index.ts", 'import { mode } from "@studio/ssh";\nprocess.stdout.write(mode);');
        project.write("src/direct.ts", 'import cpu from "@studio/cpu";\nprocess.stdout.write(typeof cpu);');
        const addon = "node_modules/@studio/cpu/build/Release/cpu.node";
        expect(await invoke(["build", "--cwd", project.root])).toContain(addon);
        expect(await runBundle(project.root)).toBe("MODULE_NOT_FOUND");
        await expect(invoke(["build", "--cwd", project.root, "src/direct.ts"])).rejects.toThrow();
        compileAddon(join(project.root, addon), "getpid", []);

        for (const specifier of ["./build/Release/cpu.node", "./build/Release/cpu"]) {
            installPackage(project, "@studio/cpu", { "index.js": `module.exports = require("${specifier}");` });
            expect(await invoke(["build", "--cwd", project.root])).not.toContain(addon);
            expect(await runBundle(project.root)).toBe("native");
            await invoke(["build", "--cwd", project.root, "src/direct.ts"]);
            expect(await runBundle(project.root)).toBe("number");
        }
    });

    it("fails a build whose own code loads a native addon in a try block without importing it with ?url", async () => {
        using project = createProject();
        project.write("native/hash.node", Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
        project.write("src/index.ts", 'import "./hash.cjs";');

        for (const load of ["require", 'require("node:module").createRequire(__filename)']) {
            project.write("src/hash.cjs", `try {\n    ${load}("../native/hash.node");\n} catch {}`);
            await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        }

        project.write("src/hash.cjs", 'try {\n    require("../native/missing.node");\n} catch {}');
        await invoke(["build", "--cwd", project.root]);
    });

    it("emits an addon built for a 32-bit machine that a module imports with ?url", async () => {
        using project = createProject();
        const addon = Buffer.alloc(64);
        addon.set([0x7f, 0x45, 0x4c, 0x46, 0x01, 0x01, 0x01]);
        project.write("prebuilds/arm/hash.node", addon);

        project.write(
            "src/index.ts",
            'import addonPath from "../prebuilds/arm/hash.node?url";\nprocess.stdout.write(addonPath);',
        );

        await invoke(["build", "--cwd", project.root]);
        expect(readFileSync(await runBundle(project.root))).toEqual(addon);
    });

    it("builds without a warning a dependency that loads an addon it imports with ?url", async () => {
        using project = createProject();

        installPackage(
            project,
            "@studio/hash",
            {
                "hash.node": Buffer.from([0x7f, 0x45, 0x4c, 0x46]),
                "index.js": `import { createRequire } from "node:module";
                    import addonPath from "./hash.node?url";
                    export const loadHash = () => createRequire(import.meta.url)(addonPath);`,
            },
            "module",
        );

        project.write(
            "src/index.ts",
            'import { loadHash } from "@studio/hash";\nprocess.stdout.write(typeof loadHash);',
        );

        expect(await invoke(["build", "--cwd", project.root])).not.toContain("node_modules/@studio/hash/index.js");
    });

    it.each(["look.pcss", "card.module.css"])("fails a build that installs %s, but gives its text", async (name) => {
        using project = createProject();
        project.write(`src/${name}`, ".look { color: red; }");
        project.write("src/index.ts", `import text from "./${name}?raw";\nprocess.stdout.write(text);`);
        await invoke(["build", "--cwd", project.root]);
        project.write("src/index.ts", `import "./${name}";`);
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        project.write("src/index.ts", 'import "./theme.css";');
        project.write("src/theme.css", `@import "./${name}";`);
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
    });

    it("warns about the module-level directives a build drops, except React's", async () => {
        using project = createProject();

        for (const [name, directive] of [
            ["boundary", "use client"],
            ["actions", "use server"],
            ["legacy", "use custom"],
        ]) {
            project.write(
                `node_modules/@studio/${name}/package.json`,
                JSON.stringify({ name: `@studio/${name}`, version: "1.0.0", type: "module", exports: "./index.js" }),
            );

            project.write(
                `node_modules/@studio/${name}/index.js`,
                `"${directive}";\nexport const ${name} = "${name}";`,
            );
        }

        project.write(
            "src/index.ts",
            `import { actions } from "@studio/actions";
            import { boundary } from "@studio/boundary";
            import { legacy } from "@studio/legacy";
            process.stdout.write(boundary + actions + legacy);`,
        );

        const output = await invoke(["build", "--cwd", project.root]);

        expect(output.split("\n").filter((line) => line.includes("MODULE_LEVEL_DIRECTIVE"))).toEqual([
            expect.stringContaining("@studio/legacy"),
        ]);
    });

    it("types the asset imports a build accepts under a full library check", async () => {
        using project = createProject();

        project.write(
            "tsconfig.json",
            JSON.stringify({
                compilerOptions: {
                    module: "NodeNext",
                    strict: true,
                    skipLibCheck: false,
                    lib: ["esnext"],
                    types: ["node"],
                    noEmit: true,
                },
                include: ["src"],
            }),
        );

        project.write("src/gtkx-env.d.ts", '/// <reference types="@gtkx/cli/env" />');

        project.write(
            "src/index.ts",
            `import "./theme.css";
            import iconName from "../data/app.svg?icon";
            import fontFamily from "../data/display.ttf?font";
            import resourcePath from "../data/app.svg?resource";
            import templatePath from "../data/template.txt?url";
            import template from "../data/template.txt?raw";
            import iconData from "../data/app.svg?inline";
            import stylesheetPath from "./theme.css?url";
            import workerPath from "./worker.ts?worker&url";
            const paths: string[] = [resourcePath, templatePath, stylesheetPath, workerPath];
            const values: string[] = [...paths, iconName, fontFamily, template, iconData];
            export const summary = [...values, import.meta.env.MODE, String(import.meta.hot === undefined)].join();`,
        );

        const tsc = fileURLToPath(new URL("../../../node_modules/.bin/tsc", import.meta.url));

        const typecheck = async () => {
            try {
                await promisify(execFile)(tsc, ["-p", ".", "--pretty", "false"], {
                    cwd: project.root,
                    timeout: 180_000,
                });

                return "";
            } catch (error) {
                return String((error as { stdout?: unknown }).stdout);
            }
        };

        expect(await typecheck()).toBe("");
        project.write("src/logo.ts", 'export { default } from "../data/app.svg";');
        expect(await typecheck()).toMatch(/^src\/logo\.ts\(1,25\): error TS2307: [^\n]*\n$/);
    });

    it("declares the asset imports of the modules that parse when another does not", async () => {
        using project = createProject();
        project.write("tmp/broken.js", "function broken( {");
        project.write("src/index.ts", 'export { default } from "../data/app.svg?icon=example";');
        await invoke(["codegen", "--cwd", project.root]);
        expect(readFileSync(join(project.root, "node_modules/.gtkx/env.d.ts"), "utf8")).toContain("?icon=example");
    });

    it("types the GSettings schemas the project imports, symlinked and aliased ones included, from declarations beside each", async () => {
        using project = createProject();

        const writeTsconfig = (compilerOptions: Record<string, unknown>) =>
            project.write(
                "tsconfig.json",
                JSON.stringify({
                    compilerOptions: { module: "NodeNext", strict: true, types: [], noEmit: true, ...compilerOptions },
                    include: ["src", "tests"],
                }),
            );

        const schema = (id: string) =>
            `<schemalist>
                <schema id="${id}" path="/${id.replaceAll(".", "/")}/">
                    <key name="preview" type="b"><default>true</default></key>
                </schema>
            </schemalist>`;

        const declarations = (path: string) => join(project.root, path.replace(".gschema.xml", ".gschema.d.xml.ts"));
        const tsc = fileURLToPath(new URL("../../../node_modules/.bin/tsc", import.meta.url));

        const typecheck = async () => {
            try {
                await promisify(execFile)(tsc, ["-p", ".", "--pretty", "false"], {
                    cwd: project.root,
                    timeout: 180_000,
                });

                return "";
            } catch (error) {
                return String((error as { stdout?: unknown }).stdout);
            }
        };

        writeTsconfig({ allowArbitraryExtensions: true });
        project.write("data/org.gtkx.example.gschema.xml", schema("org.gtkx.example"));
        project.write("tests/fixtures/org.gtkx.example.fixture.gschema.xml", schema("org.gtkx.example.fixture"));
        project.write("data/retired/org.gtkx.retired.gschema.xml", schema("org.gtkx.retired"));
        project.write("data/retired/org.gtkx.custom.gschema.d.xml.ts", "export {};\n");
        project.write("shared/org.gtkx.linked.gschema.xml", schema("org.gtkx.linked"));
        project.write("unpacked/org.gtkx.example.gschema.xml", schema("org.gtkx.example"));

        project.write(
            "reference/org.gnome.desktop.interface.gschema.xml",
            `<schemalist>
                <schema id="org.gnome.desktop.interface" path="/org/gnome/desktop/interface/">
                    <key name="toolbar-style" enum="org.gnome.desktop.GDesktopToolbarStyle">
                        <default>'both-horiz'</default>
                    </key>
                </schema>
            </schemalist>`,
        );

        symlinkSync("../shared/org.gtkx.linked.gschema.xml", join(project.root, "data/org.gtkx.linked.gschema.xml"));

        project.write(
            "src/linked.ts",
            `import schema from "../data/org.gtkx.linked.gschema.xml";
            export const id: "org.gtkx.linked" = schema.id;`,
        );

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                type: "module",
                imports: { "#/*": "./src/*" },
                dependencies: { "example-density": "1.0.0" },
            }),
        );

        project.write("src/org.gtkx.aliased.gschema.xml", schema("org.gtkx.aliased"));

        project.write(
            "src/aliased.ts",
            `import schema from "#/org.gtkx.aliased.gschema.xml";
            export const id: "org.gtkx.aliased" = schema.id;`,
        );

        project.write(
            "node_modules/example-density/package.json",
            JSON.stringify({
                name: "example-density",
                type: "module",
                exports: { "./*.gschema.xml": "./*.gschema.xml" },
                peerDependencies: { "@gtkx/react": "*" },
            }),
        );

        project.write("node_modules/example-density/org.gtkx.density.gschema.xml", schema("org.gtkx.density"));
        project.write("scripts/density.ts", 'import "example-density/org.gtkx.density.gschema.xml";');

        project.write(
            "src/index.ts",
            `import schema from "../data/org.gtkx.example.gschema.xml";
            export const id: "org.gtkx.example" = schema.id;
            export const preview: "b" = schema.keys.preview;`,
        );

        project.write("src/retired.ts", 'export { default } from "../data/retired/org.gtkx.retired.gschema.xml";');

        project.write(
            "tests/fixture.ts",
            `import schema from "./fixtures/org.gtkx.example.fixture.gschema.xml";
            export const id: "org.gtkx.example.fixture" = schema.id;`,
        );

        expect(await invoke(["codegen", "--cwd", project.root])).not.toContain("allowArbitraryExtensions");
        expect(existsSync(declarations("data/retired/org.gtkx.retired.gschema.xml"))).toBe(true);
        expect(existsSync(declarations("unpacked/org.gtkx.example.gschema.xml"))).toBe(false);
        expect(existsSync(declarations("node_modules/example-density/org.gtkx.density.gschema.xml"))).toBe(false);
        expect(existsSync(declarations("reference/org.gnome.desktop.interface.gschema.xml"))).toBe(false);
        expect(await typecheck()).toBe("");
        project.write("src/typo.ts", 'export { default } from "../dta/org.gtkx.example.gschema.xml";');
        expect(await typecheck()).toMatch(/^src\/typo\.ts\(1,25\): error TS2307: [^\n]*\n$/);
        unlinkSync(join(project.root, "src/typo.ts"));
        unlinkSync(join(project.root, "src/retired.ts"));
        writeTsconfig({});
        expect(await invoke(["codegen", "--cwd", project.root])).toContain("allowArbitraryExtensions");
        expect(existsSync(declarations("data/retired/org.gtkx.retired.gschema.xml"))).toBe(false);
        expect(existsSync(join(project.root, "data/retired/org.gtkx.custom.gschema.d.xml.ts"))).toBe(true);
        expect(existsSync(declarations("data/org.gtkx.example.gschema.xml"))).toBe(true);
    });

    it("types and bundles the installed GSettings schemas settingsSchemas lists, without a copy of them", async () => {
        using project = createProject({ settingsSchemas: ["org.gtkx.desktop.interface"] });
        using system = mkdtempDisposableSync(join(tmpdir(), "gtkx-system-schemas-"));
        linkWorkspaceBindings(project.root);

        writeFileSync(
            join(system.path, "org.gtkx.desktop.gschema.xml"),
            `<schemalist>
                <schema id="org.gtkx.desktop.interface" path="/org/gtkx/desktop/interface/">
                    <key name="color-scheme" enum="org.gtkx.desktop.ColorScheme"><default>'prefer-light'</default></key>
                    <key name="font-name" type="s"><default>'Sans 10'</default></key>
                </schema>
                <schema id="org.gtkx.desktop.unrelated" path="/org/gtkx/desktop/unrelated/">
                    <key name="mode" type="s"><default>'none'</default></key>
                </schema>
            </schemalist>`,
        );

        writeFileSync(
            join(system.path, "org.gtkx.desktop.enums.xml"),
            `<schemalist>
                <enum id="org.gtkx.desktop.ColorScheme">
                    <value nick="default" value="0"/>
                    <value nick="prefer-dark" value="1"/>
                    <value nick="prefer-light" value="2"/>
                </enum>
            </schemalist>`,
        );

        await promisify(execFile)("glib-compile-schemas", [system.path]);
        vi.stubEnv("GSETTINGS_SCHEMA_DIR", system.path);

        project.write(
            "tsconfig.json",
            JSON.stringify({
                compilerOptions: { module: "NodeNext", strict: true, types: [], noEmit: true },
                files: ["node_modules/.gtkx/env.d.ts"],
                include: ["types"],
            }),
        );

        project.write(
            "types/desktop.ts",
            `import desktop from "gsettings:org.gtkx.desktop.interface";
            export const kind: "enum" = desktop.keys["color-scheme"];
            export const preferDark: 1 = desktop.values["color-scheme"]["prefer-dark"];`,
        );

        project.write(
            "src/index.ts",
            `import { Settings } from "@gtkx/gi/gio";
            import desktop from "gsettings:org.gtkx.desktop.interface";
            const scheme = new Settings({ schemaId: desktop.id }).getEnum("color-scheme");
            process.stdout.write(JSON.stringify([scheme, desktop.values["color-scheme"]["prefer-light"]]));`,
        );

        const tsc = fileURLToPath(new URL("../../../node_modules/.bin/tsc", import.meta.url));

        const typecheck = async () => {
            try {
                await promisify(execFile)(tsc, ["-p", ".", "--pretty", "false"], {
                    cwd: project.root,
                    timeout: 180_000,
                });

                return "";
            } catch (error) {
                return String((error as { stdout?: unknown }).stdout);
            }
        };

        await invoke(["codegen", "--cwd", project.root]);
        expect(await typecheck()).toBe("");

        project.write(
            "types/missing.ts",
            'import desktop from "gsettings:org.gtkx.desktop.interface";\nexport const kind = desktop.keys.missing;',
        );

        expect(await typecheck()).toMatch(/^types\/missing\.ts\(2,34\): error TS2339: [^\n]*\n$/);
        await invoke(["build", "--cwd", project.root]);

        const result = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], {
            env: { ...process.env, GSETTINGS_BACKEND: "memory" },
            timeout: 30_000,
        });

        expect(JSON.parse(result.stdout)).toEqual([2, 2]);

        expect(
            readdirSync(join(project.root, "dist")).filter(
                (name) => name.endsWith(".gschema.xml") || name === "gschemas.compiled",
            ),
        ).toEqual([]);

        project.write(
            "gtkx.config.ts",
            `export default ${JSON.stringify({
                applicationId: "org.gtkx.example",
                codegen: false,
                agents: { reference: false, rules: false },
                settingsSchemas: ["org.gtkx.desktop.missing"],
            })};`,
        );

        await expect(invoke(["codegen", "--cwd", project.root])).rejects.toThrow();
    });

    it("builds and runs an app that reads GTK's settings schemas from Glitter on a system without them", async () => {
        using project = createProject({ glitter: true, settingsSchemas: ["org.gtk.gtk4.Settings.FileChooser"] });
        linkWorkspaceBindings(project.root);
        vi.stubEnv("XDG_DATA_DIRS", join(project.root, "share"));

        project.write(
            "src/index.ts",
            `import { Settings } from "@gtkx/gi/gio";
            import { lookupSettingsSchema, readSetting } from "@gtkx/react/settings";
            import fileChooser from "gsettings:org.gtk.gtk4.Settings.FileChooser";
            const settings = new Settings({ settingsSchema: lookupSettingsSchema(fileChooser) });
            const key = "sort-directories-first";
            process.stdout.write(JSON.stringify([readSetting(fileChooser, key), settings.getBoolean(key)]));`,
        );

        await invoke(["build", "--cwd", project.root]);
        expect(JSON.parse(await runBundle(project.root))).toEqual([true, true]);
    });

    it("types copies of a GSettings schema and rejects only a build that bundles differing ones", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "tsconfig.json",
            JSON.stringify({
                compilerOptions: {
                    module: "NodeNext",
                    strict: true,
                    skipLibCheck: false,
                    allowArbitraryExtensions: true,
                    types: [],
                    noEmit: true,
                },
                include: ["src"],
            }),
        );

        const schema = (key: string) =>
            `<schemalist>
                <schema id="org.gtkx.example" path="/org/gtkx/example/">
                    <key name="${key}" type="b"><default>true</default></key>
                </schema>
            </schemalist>`;

        for (const chapter of ["editor", "viewer", "linked"]) {
            project.write(
                `src/${chapter}/settings.ts`,
                `import schema from "./data/org.gtkx.example.gschema.xml";\nexport const id: "org.gtkx.example" = schema.id;`,
            );
        }

        project.write("src/editor/data/org.gtkx.example.gschema.xml", schema("preview"));
        project.write("src/viewer/data/org.gtkx.example.gschema.xml", schema("preview"));
        symlinkSync("../editor/data", join(project.root, "src/linked/data"), "dir");
        const tsc = fileURLToPath(new URL("../../../node_modules/.bin/tsc", import.meta.url));
        await invoke(["codegen", "--cwd", project.root]);
        await promisify(execFile)(tsc, ["-p", "."], { cwd: project.root, timeout: 180_000 });
        project.write("src/viewer/data/org.gtkx.example.gschema.xml", schema("sidebar"));
        project.write("src/viewer/missing.ts", 'export { default } from "./data/org.gtkx.missing.gschema.xml";');

        project.write(
            "src/viewer/key.ts",
            'import schema from "./data/org.gtkx.example.gschema.xml";\nexport const key: "b" = schema.keys.sidebar;',
        );

        project.write("src/index.ts", 'export { id } from "./editor/settings.js";');
        await invoke(["build", "--cwd", project.root]);
        await expect(promisify(execFile)(tsc, ["-p", "."], { cwd: project.root, timeout: 180_000 })).rejects.toThrow();
        rmSync(join(project.root, "src/viewer/missing.ts"));
        await promisify(execFile)(tsc, ["-p", "."], { cwd: project.root, timeout: 180_000 });
        project.write("src/index.ts", 'export * from "./editor/settings.js";\nexport { key } from "./viewer/key.js";');
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
    });

    it("generates and builds beside unusable GSettings schemas that only unused modules import, but not once they are used", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        const schema = (key: string) =>
            `<schemalist><schema id="org.gtkx.example" path="/org/gtkx/example/">${key}</schema></schemalist>`;

        const app = schema('<key name="value" type="b"><default>true</default></key>');
        const entry = 'export { default } from "../data/org.gtkx.example.gschema.xml";';

        const unusable = {
            copy: app,
            malformed: "<schemalist><schema",
            rejected: schema('<key name="value" type="b"/>').replaceAll("example", "rejected"),
        };

        project.write("data/org.gtkx.example.gschema.xml", app);
        project.write("src/index.ts", entry);

        for (const [name, content] of Object.entries(unusable)) {
            project.write(`data/${name}.gschema.xml`, content);
            project.write(`src/${name}.ts`, `export { default as ${name} } from "../data/${name}.gschema.xml";`);
        }

        await invoke(["codegen", "--cwd", project.root]);
        expect(existsSync(join(project.root, "data/org.gtkx.example.gschema.d.xml.ts"))).toBe(true);
        await invoke(["build", "--cwd", project.root]);

        for (const name of Object.keys(unusable)) {
            project.write("src/index.ts", `${entry}\nexport * from "./${name}.js";`);
            await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        }
    });

    it("bundles stylesheets imported with ?resource, warning about unbundled url() targets, while a slower Vite plugin resolves another import", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        for (const name of ["base", "dark"]) {
            project.write(`data/${name}.css`, `.${name} { color: red; }`);
        }

        project.write(
            "data/style.css",
            `@import url("base.css");
            .style { color: red; background-image: url("missing.png"); }`,
        );

        project.write(
            "vite.config.ts",
            `export default {
                plugins: [{
                    name: "slow-resolve",
                    enforce: "pre",
                    async resolveId(source) {
                        if (source.includes("/style.css") && !source.includes("?resource")) {
                            await new Promise((resolve) => setTimeout(resolve, 500));
                        }
                        return null;
                    },
                }],
            };`,
        );

        project.write("src/dark.ts", 'export { default } from "../data/dark.css?resource";');

        project.write(
            "src/index.ts",
            `import base from "../data/base.css?resource";
            import style from "../data/style.css?resource";
            import dark from "./dark.ts";
            export const paths = [base, style, dark];`,
        );

        const output = await invoke(["build", "--cwd", project.root]);
        expect(builtModules(project.root).join("\n")).toContain("/org/gtkx/example/data/style.css");

        expect(output.split("\n").filter((line) => line.includes("/org/gtkx/example/data/"))).toEqual([
            expect.stringContaining("/org/gtkx/example/data/missing.png"),
        ]);
    });

    it("leaves uncompiled each function that uses a library the React Compiler cannot memoize", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        const writeLibrary = (name: string, hook: string) => {
            project.write(
                `node_modules/${name}/package.json`,
                JSON.stringify({ name, version: "1.0.0", type: "module", license: "MIT", exports: "./index.js" }),
            );

            project.write(
                `node_modules/${name}/index.js`,
                `export const ${hook} = () => ({ watch: () => "", getState: () => "" });`,
            );
        };

        writeLibrary("react-hook-form", "useForm");
        writeLibrary("@tanstack/react-table", "useReactTable");
        writeLibrary("@tanstack/react-virtual", "useVirtualizer");

        project.write(
            "src/index.ts",
            `import { useForm as useGtkxForm, useFormContext } from "@gtkx/forms";
            import { useReactTable } from "@tanstack/react-table";
            import { useVirtualizer } from "@tanstack/react-virtual";
            import { useForm } from "react-hook-form";
            export const useGtkxName = () => useGtkxForm({ defaultValues: { name: "" } }).watch("name");
            export const useContextName = () => useFormContext().watch("name");
            export const useName = () => useForm({ defaultValues: { name: "" } }).watch("name");
            export const useTable = () => useReactTable({}).getState();
            export const useRows = () => useVirtualizer({}).getState();
            export const useGreeting = (name) => ["hello", name];`,
        );

        const output = await invoke(["build", "--cwd", project.root]);
        const reports = output.split("\n").filter((line) => line.includes("src/index.ts:"));

        expect(reports).toEqual([
            expect.stringMatching(/\buseGtkxName\b/),
            expect.stringMatching(/\buseContextName\b/),
            expect.stringMatching(/\buseName\b/),
            expect.stringMatching(/\buseTable\b/),
            expect.stringMatching(/\buseRows\b/),
        ]);
    });
});

describe("gtkx build in a component library", () => {
    const typescript = fileURLToPath(new URL("../../../node_modules/@typescript/native", import.meta.url));

    const installTypeScript = (project: ReturnType<typeof createProject>, compilerOptions: Record<string, unknown>) => {
        symlinkSync(typescript, join(project.root, "node_modules/typescript"), "dir");

        project.write(
            "tsconfig.json",
            JSON.stringify({
                compilerOptions: {
                    target: "ESNext",
                    module: "NodeNext",
                    moduleResolution: "NodeNext",
                    jsx: "react-jsx",
                    strict: true,
                    skipLibCheck: true,
                    allowArbitraryExtensions: true,
                    lib: ["esnext"],
                    types: ["node", "react"],
                    noEmit: true,
                    ...compilerOptions,
                },
                include: ["src/**/*", "gtkx.config.ts"],
            }),
        );
    };

    const createLibrary = (compilerOptions: Record<string, unknown> = {}, config: Record<string, unknown> = {}) => {
        const project = createProject({ applicationId: undefined, ...config });
        linkWorkspaceBindings(project.root);
        installTypeScript(project, compilerOptions);
        project.write("src/gtkx-env.d.ts", '/// <reference types="@gtkx/cli/env" />');

        project.write(
            "src/index.ts",
            `export { Legend } from "./legend.js";
            export { pickTone } from "./pick.js";
            export { default as settings } from "./schemas/org.example.ui.gschema.xml";`,
        );

        project.write("src/tone.d.ts", 'export type Tone = "warm" | "cold";');

        project.write(
            "src/pick.ts",
            'import type { Tone } from "./tone.js";\nexport const pickTone = (tone: Tone): Tone => tone;',
        );

        project.write(
            "src/schemas/org.example.ui.gschema.xml",
            `<schemalist>
                <schema id="org.example.ui" path="/org/example/ui/">
                    <key name="tone" type="s"><default>'warm'</default><summary>Swatch tone</summary></key>
                </schema>
            </schemalist>`,
        );

        project.write(
            "src/legend.tsx",
            `import { GtkBox, GtkImage, GtkLabel } from "@gtkx/jsx/gtk";
            import "./legend.css";
            import chart from "./images/chart.png?resource";
            import swatchIcon from "./icons/scalable/actions/example-swatch-symbolic.svg?icon";
            import { Swatch } from "./parts/swatch.js";
            export const Legend = ({ label }: { label: string }) => (
                <GtkBox cssClasses={["legend"]}>
                    <GtkImage resource={chart} />
                    <Swatch iconName={swatchIcon} />
                    <GtkLabel label={label} />
                </GtkBox>
            );`,
        );

        project.write(
            "src/parts/swatch.tsx",
            `import { GtkImage } from "@gtkx/jsx/gtk";
            export const Swatch = ({ iconName }: { iconName: string }) => <GtkImage iconName={iconName} />;`,
        );

        project.write(
            "src/legend.css",
            '@import "./base.css";\n.legend { background-image: url("images/paper.png"); }',
        );

        project.write("src/base.css", ".legend { padding: 6px; }");
        project.write("src/images/chart.png", "chart");
        project.write("src/images/paper.png", "paper");
        project.write("src/images/unused.png", "unused");
        project.write("src/icons/scalable/actions/example-swatch-symbolic.svg", "<svg/>");

        project.write(
            "src/legend.test.tsx",
            'import { expect, it } from "vitest";\nit("adds", () => expect(1 + 1).toBe(2));',
        );

        project.write(
            "src/legend.stories.tsx",
            'import { Legend } from "./legend.js";\nexport default { component: Legend };',
        );

        return project;
    };

    const outputFiles = (root: string): string[] =>
        readdirSync(join(root, "dist"), { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .map((entry) => relative(join(root, "dist"), join(entry.parentPath, entry.name)))
            .toSorted();

    it("emits a module and a declaration for each source module but tests and stories, with the files they import and the declarations they refer to beside them, and their imports as written", async () => {
        using project = createLibrary();
        await invoke(["build", "--cwd", project.root]);

        expect(outputFiles(project.root)).toEqual(
            [
                "base.css",
                "icons/scalable/actions/example-swatch-symbolic.svg",
                "images/chart.png",
                "images/paper.png",
                "index.d.ts",
                "index.js",
                "legend.css",
                "legend.d.ts",
                "legend.js",
                "parts/swatch.d.ts",
                "parts/swatch.js",
                "pick.d.ts",
                "pick.js",
                "schemas/org.example.ui.gschema.d.xml.ts",
                "schemas/org.example.ui.gschema.xml",
                "tone.d.ts",
            ].toSorted(),
        );

        const legend = readFileSync(join(project.root, "dist/legend.js"), "utf8");
        const sources = [...legend.matchAll(/^import (?:.* from )?"([^"]+)";$/gm)].map(([, source]) => source);

        expect(sources.filter((source) => source?.startsWith("react/") !== true)).toEqual([
            "@gtkx/jsx/gtk",
            "./legend.css",
            "./images/chart.png?resource",
            "./icons/scalable/actions/example-swatch-symbolic.svg?icon",
            "./parts/swatch.js",
        ]);
    });

    it.each([
        { setting: undefined, repeated: "nothing", calls: 2 },
        { setting: false, repeated: "every row", calls: 4 },
    ])(
        "renders $repeated again in an app that changes another prop of a component when reactCompiler is $setting",
        async ({ setting, calls }) => {
            using library = createLibrary({}, { reactCompiler: setting });

            library.write(
                "src/rows.tsx",
                `import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
                type RowsProps = { title: string; rows: string[]; formatRow: (row: string) => string };
                export const Rows = ({ title, rows, formatRow }: RowsProps) => (
                    <GtkBox name={title}>
                        {rows.map((row) => (
                            <GtkLabel key={row}>{formatRow(row)}</GtkLabel>
                        ))}
                    </GtkBox>
                );`,
            );

            await invoke(["build", "--cwd", library.root]);
            using app = createProject();
            linkWorkspaceBindings(app.root);
            const installed = join(app.root, "node_modules/@example/ui");
            cpSync(join(library.root, "dist"), join(installed, "dist"), { recursive: true });

            app.write(
                "node_modules/@example/ui/package.json",
                JSON.stringify({ name: "@example/ui", version: "1.0.0", type: "module", exports: "./dist/rows.js" }),
            );

            app.write(
                "src/index.tsx",
                `import { Rows } from "@example/ui";
                import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
                import { createRoot, quit } from "@gtkx/react";
                import { useEffect, useState } from "react";
                const rows = ["first", "second"];
                let calls = 0;
                const formatRow = (row: string) => {
                    calls++;
                    return row;
                };
                const App = () => {
                    const [title, setTitle] = useState("before");
                    useEffect(() => {
                        if (title === "after") {
                            process.stdout.write(String(calls));
                            quit();
                        }
                    }, [title]);
                    return (
                        <AdwApplication>
                            <AdwApplicationWindow onMap={() => setTitle("after")}>
                                <Rows title={title} rows={rows} formatRow={formatRow} />
                            </AdwApplicationWindow>
                        </AdwApplication>
                    );
                };
                createRoot().render(<App />);`,
            );

            await invoke(["build", "--cwd", app.root, "src/index.tsx"]);
            const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

            try {
                expect(await runBundle(app.root)).toBe(String(calls));
            } finally {
                stopDisplay();
            }
        },
    );

    it("compiles a module that inlines a const enum and exports a type of another module again", async () => {
        using project = createLibrary({ rewriteRelativeImportExtensions: true });

        project.write(
            "src/level.ts",
            "export const enum Level { High = 3 }\nexport interface Reading { value: number }",
        );

        project.write(
            "src/use-readings.ts",
            `import { useState } from "react";
            import { Level, Reading } from "./level.ts";
            export { Reading };
            export const useReadings = (readings: Reading[]) => {
                const [level] = useState<number>(Level.High);
                return readings.filter(({ value }) => value > level);
            };`,
        );

        await invoke(["build", "--cwd", project.root]);
        const load = 'import("./dist/use-readings.js").then((module) => console.log(Object.keys(module).join()))';
        const { stdout } = await promisify(execFile)(process.execPath, ["--eval", load], { cwd: project.root });
        expect(stdout.trim()).toBe("useReadings");
    });

    it("reports a function the React Compiler skips, and maps a compiled module, by the positions in its source", async () => {
        using project = createLibrary({ sourceMap: true });

        const source = `import { GtkLabel } from "@gtkx/jsx/gtk";
type CounterProps = { count: bigint; caption: string };
export const Caption = ({ caption }: CounterProps) => <GtkLabel label={caption} tooltipText="marked" />;
export const Counter = ({ count }: CounterProps) => <GtkLabel label={String(count + 1n)} />;`;

        const positionFor = (code: string, text: string) => {
            const lines = code.split("\n");
            const line = lines.findIndex((candidate) => candidate.includes(text));

            return { line: line + 1, column: String(lines[line]).indexOf(text) + 1 };
        };

        project.write("src/counter.tsx", source);
        const output = await invoke(["build", "--cwd", project.root]);
        const skipped = positionFor(source, "1n");

        expect(output.split("\n").filter((line) => line.includes("src/counter.tsx:"))).toEqual([
            expect.stringContaining(
                `Counter uncompiled at ${project.root}/src/counter.tsx:${skipped.line}:${skipped.column}:`,
            ),
        ]);

        const compiled = readFileSync(join(project.root, "dist/counter.js"), "utf8");
        const map = JSON.parse(readFileSync(join(project.root, "dist/counter.js.map"), "utf8")) as SourceMapPayload;
        const generated = positionFor(compiled, '"marked"');
        const marked = positionFor(source, '"marked"');
        expect(compiled.trimEnd().split("\n").at(-1)).toBe("//# sourceMappingURL=counter.js.map");

        expect(new SourceMap(map).findOrigin(generated.line, generated.column)).toMatchObject({
            fileName: "../src/counter.tsx",
            lineNumber: marked.line,
            columnNumber: marked.column,
        });
    });

    it.each([
        { emitDeclarationOnly: true },
        { declarationDir: "types" },
        { incremental: true, tsBuildInfoFile: "node_modules/.cache/library.tsbuildinfo" },
        { composite: true, tsBuildInfoFile: "node_modules/.cache/library.tsbuildinfo" },
    ])("writes each module and its declaration, only to dist, in every build with %o", async (compilerOptions) => {
        using project = createLibrary(compilerOptions);
        const entries = readdirSync(project.root);
        await invoke(["build", "--cwd", project.root]);
        const files = outputFiles(project.root);

        expect(files).toEqual(
            expect.arrayContaining(["index.d.ts", "index.js", "legend.d.ts", "legend.js", "pick.d.ts", "pick.js"]),
        );

        await invoke(["build", "--cwd", project.root]);
        expect(outputFiles(project.root)).toEqual(files);
        expect(readdirSync(project.root).toSorted()).toEqual([...entries, ".gtkx", "dist"].toSorted());
        expect(readdirSync(join(project.root, ".gtkx"))).toEqual([]);
    });

    it.each([
        {
            option: "files",
            settings: { files: ["${configDir}/types/tones.d.ts"] },
            sources: {
                "types/tones.d.ts": 'declare const defaultTone: "warm";',
                "src/tone.ts": "export const tone: string = defaultTone;",
            },
        },
        {
            option: "paths",
            settings: { compilerOptions: { paths: { "#tones": ["${configDir}/types/tones.d.ts"] } } },
            sources: {
                "types/tones.d.ts": 'export type Tone = "warm" | "cold";',
                "src/tone.ts": 'import type { Tone } from "#tones";\nexport const tone: Tone = "warm";',
            },
        },
        {
            option: "typeRoots",
            settings: { compilerOptions: { typeRoots: ["${configDir}/types"], types: ["tones"] } },
            sources: {
                "types/tones/index.d.ts": 'declare const defaultTone: "warm";',
                "src/tone.ts": "export const tone: string = defaultTone;",
            },
        },
        {
            option: "exclude",
            settings: { exclude: ["${configDir}/src/draft.ts"] },
            sources: {
                "src/draft.ts": 'export const draft: number = "draft";',
                "src/tone.ts": 'export const tone = "warm";',
            },
        },
    ])("takes ${configDir} in $option of a shared configuration as the library", async ({ settings, sources }) => {
        using project = createProject({ applicationId: undefined });
        installTypeScript(project, {});
        renameSync(join(project.root, "tsconfig.json"), join(project.root, "tsconfig.base.json"));
        project.write("shared/tsconfig.json", JSON.stringify({ extends: "../tsconfig.base.json", ...settings }));
        project.write("tsconfig.json", JSON.stringify({ extends: "./shared/tsconfig.json", include: ["src"] }));

        for (const [path, content] of Object.entries(sources)) {
            project.write(path, content);
        }

        await invoke(["build", "--cwd", project.root]);
        expect(outputFiles(project.root)).toEqual(["index.d.ts", "index.js", "tone.d.ts", "tone.js"]);
    });

    it("fails when tsconfig.json leaves JSX in the modules", async () => {
        using project = createLibrary({ jsx: "preserve" });
        rmSync(join(project.root, "src"), { recursive: true });

        project.write(
            "src/index.tsx",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            export const Caption = () => <GtkLabel label="caption" />;`,
        );

        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        expect(existsSync(join(project.root, "dist"))).toBe(false);
    });

    it("writes declarations that import the binding packages when tsconfig.json maps them to their files", async () => {
        using project = createProject({ applicationId: undefined, codegen: true, libraries: ["Gio-2.0"] });

        installTypeScript(project, {
            paths: { "@gtkx/gi/*": ["./node_modules/.gtkx/gi/*/index.d.ts", "./node_modules/.gtkx/gi/*.d.ts"] },
        });

        project.write(
            "src/index.ts",
            `import * as Gio from "@gtkx/gi/gio";
            export const readSetting = (settings: Gio.Settings, key: string) => settings.getValue(key);`,
        );

        await invoke(["build", "--cwd", project.root]);

        expect(readFileSync(join(project.root, "dist/index.d.ts"), "utf8")).toContain(
            'import("@gtkx/gi/glib").Variant',
        );
    });

    it("replaces its earlier output, restored without the project's .gtkx directory, and keeps it when a module fails to type-check", async () => {
        using project = createLibrary();
        project.write("src/extra.ts", 'export const extra = "extra";');
        await invoke(["build", "--cwd", project.root]);
        unlinkSync(join(project.root, "src/extra.ts"));
        rmSync(join(project.root, ".gtkx"), { recursive: true });
        await invoke(["build", "--cwd", project.root]);
        const built = outputFiles(project.root);
        const index = readFileSync(join(project.root, "dist/index.js"), "utf8");
        expect(built).not.toContain("extra.js");
        project.write("src/index.ts", 'export { Legend } from "./legend.js";\nexport const count: number = "three";');
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        expect(outputFiles(project.root)).toEqual(built);
        expect(readFileSync(join(project.root, "dist/index.js"), "utf8")).toBe(index);
    });

    it("fails on an import of a missing file, or of a file outside src, keeping the earlier output", async () => {
        using project = createLibrary();
        await invoke(["build", "--cwd", project.root]);
        const built = outputFiles(project.root);
        const swatch = readFileSync(join(project.root, "src/parts/swatch.tsx"), "utf8");
        const stylesheet = readFileSync(join(project.root, "src/legend.css"), "utf8");
        project.write("src/parts/swatch.tsx", `import "./swatch.css";\n${swatch}`);
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        expect(outputFiles(project.root)).toEqual(built);
        project.write("src/parts/swatch.tsx", swatch);
        project.write("src/legend.css", `${stylesheet}\n.swatch { background-image: url("images/missing.png"); }`);
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        expect(outputFiles(project.root)).toEqual(built);
        project.write("src/legend.css", stylesheet);
        project.write("data/logo.png", "logo");
        project.write("src/logo.ts", 'export { default } from "../data/logo.png?resource";');
        await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        expect(outputFiles(project.root)).toEqual(built);
    });

    it("fails when a module loads a file beside it that nothing copies, keeping the earlier output", async () => {
        using project = createLibrary();
        await invoke(["build", "--cwd", project.root]);
        const built = outputFiles(project.root);
        project.write("src/data.json", '{ "tone": "warm" }');

        project.write(
            "src/worker.ts",
            'import { parentPort } from "node:worker_threads";\nparentPort?.postMessage(1);',
        );

        for (const source of [
            `import { readFileSync } from "node:fs";
            export const data = (): string => readFileSync(new URL("./data.json", import.meta.url), "utf8");`,
            `import { readFileSync } from "node:fs";
            import { join } from "node:path";
            export const data = (): string => readFileSync(join(import.meta.dirname, "data.json"), "utf8");`,
            `import { createRequire } from "node:module";
            const load = createRequire(import.meta.url);
            export const data = (): unknown => load("./data.json");`,
            `import { Worker } from "node:worker_threads";
            export const start = (): Worker => new Worker(new URL("./worker.ts", import.meta.url));`,
            `import workerPath from "./worker.ts?worker&url";
            export const path: string = workerPath;`,
        ]) {
            project.write("src/data.ts", source);
            await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
            expect(outputFiles(project.root)).toEqual(built);
        }
    });

    it("accepts the files its modules load that it copies or compiles, or that the package holds outside src", async () => {
        using project = createLibrary();
        project.write("src/data.json", '{ "tone": "warm" }');

        project.write(
            "src/worker.ts",
            'import { parentPort } from "node:worker_threads";\nparentPort?.postMessage(1);',
        );

        project.write(
            "src/data.ts",
            `import { readFileSync } from "node:fs";
            import { Worker } from "node:worker_threads";
            import dataPath from "./data.json?url";
            import workerPath from "./worker.js?worker&url";
            export const paths: string[] = [dataPath, workerPath];
            export const start = (): Worker => new Worker(new URL("./worker.js", import.meta.url));
            export const read = (name: "data.json" | "package.json"): string =>
                readFileSync(
                    name === "data.json" ? new URL("./data.json", import.meta.url) : new URL("../package.json", import.meta.url),
                    "utf8",
                );`,
        );

        await invoke(["build", "--cwd", project.root]);
        expect(outputFiles(project.root)).toEqual(expect.arrayContaining(["data.js", "data.json", "worker.js"]));
    });

    it("copies the shared libraries beside an addon that a module imports with ?url", async () => {
        using project = createLibrary();
        const vendor = join(project.root, "src/vendor");
        compileShared(join(vendor, "libstudio-tone.so"), "int tone_level(void) { return 7; }");

        compileAddon(join(vendor, "tone.node"), "tone_level", [
            `-L${vendor}`,
            "-l:libstudio-tone.so",
            "-Wl,-rpath,$ORIGIN",
        ]);

        project.write("src/addon.ts", 'export { default } from "./vendor/tone.node?url";');
        await invoke(["build", "--cwd", project.root]);

        expect(outputFiles(project.root)).toEqual(
            expect.arrayContaining(["vendor/libstudio-tone.so", "vendor/tone.node"]),
        );
    });

    it("replaces its earlier output when that holds scripts its modules import as files", async () => {
        using project = createLibrary();
        project.write("src/inject.js", "document.body.dataset.ready = 'true';");

        project.write(
            "src/scripts.ts",
            `import inject from "./inject.js?raw";
            import example from "./pick.ts?raw";
            export const scripts: string[] = [inject, example];`,
        );

        await invoke(["build", "--cwd", project.root]);
        project.write("src/extra.ts", 'export const extra = "extra";');
        await invoke(["build", "--cwd", project.root]);
        expect(outputFiles(project.root)).toEqual(expect.arrayContaining(["extra.js", "inject.js", "pick.ts"]));
    });

    it("refuses to replace a nonempty directory that is not a library build", async () => {
        using project = createLibrary();
        project.write("notes/plan.md", "# Plan");
        project.write("notes/script.js", "export {};");
        await expect(invoke(["build", "--cwd", project.root, "--out", "notes"])).rejects.toThrow();
        await expect(invoke(["build", "--cwd", project.root, "--out", "src"])).rejects.toThrow();
        expect(readFileSync(join(project.root, "notes/plan.md"), "utf8")).toBe("# Plan");
        expect(existsSync(join(project.root, "src/legend.tsx"))).toBe(true);
    });

    it("refuses an entry file", async () => {
        using project = createLibrary();
        await expect(invoke(["build", "src/index.ts", "--cwd", project.root])).rejects.toThrow();
        expect(existsSync(join(project.root, "dist"))).toBe(false);
    });
});
