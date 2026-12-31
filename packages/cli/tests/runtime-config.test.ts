import { createConfigLoader } from "@gtkx/config/internal";
import { runCommand } from "citty";
import { execFileSync } from "node:child_process";
import {
    chmodSync,
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
} from "node:fs";
import { join, relative } from "node:path";
import { setImmediate, setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer, resolveConfig, type ViteDevServer } from "vite";
import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";
import { createCommand } from "../dist/command.js";
import { gtkxVitePlugins } from "../dist/vite-plugins/index.js";
import gtkx from "../dist/vitest-plugin.js";
import { createProject, linkWorkspaceBindings } from "./project.js";

const frenchEnvironment = { ...process.env, LANG: "fr_FR.UTF-8", LC_ALL: "fr_FR.UTF-8", LANGUAGE: "fr" };
const chineseEnvironment = { ...process.env, LANG: "zh_CN.UTF-8", LC_ALL: "zh_CN.UTF-8", LANGUAGE: "zh_CN" };
const unsupportedLocaleEnvironment = { ...process.env, LANG: "xx_YY.UTF-8", LC_ALL: "xx_YY.UTF-8", LANGUAGE: "fr" };

const exampleSchema = (id: string, content: string): string =>
    `<schemalist><schema id="${id}" path="/${id.replaceAll(".", "/")}/">
        <key name="value" type="s">${content}</key>
    </schema></schemalist>`;

const withSchemaServer = async (
    root: string,
    run: (server: ViteDevServer, value: () => string) => void | Promise<void>,
): Promise<void> => {
    const server = await createServer({
        configFile: false,
        root,
        plugins: gtkx(),
        server: { middlewareMode: true, ws: false },
        appType: "custom",
    });

    const value = () =>
        execFileSync("gsettings", ["get", "org.gtkx.example", "value"], {
            encoding: "utf8",
            env: {
                ...process.env,
                GSETTINGS_SCHEMA_DIR: server.config.test?.env?.GSETTINGS_SCHEMA_DIR,
                GSETTINGS_BACKEND: "memory",
            },
        }).trim();

    try {
        await run(server, value);
    } finally {
        await server.close();
    }
};

const withTranslatedServer = async (
    root: string,
    run: (template: () => string, server: ViteDevServer) => Promise<void>,
): Promise<void> => {
    const server = await createServer({
        configFile: false,
        root,
        plugins: gtkxVitePlugins({ entryPath: join(root, "src/index.ts"), mode: "development" }),
        server: { middlewareMode: true, ws: false, watch: { ignored: ["**/unwatched/**"] } },
        appType: "custom",
    });

    try {
        await run(() => readFileSync(join(root, "po/org.gtkx.example.pot"), "utf8"), server);
    } finally {
        await server.close();
    }
};

const extractWithCodegen = async (root: string): Promise<void> => {
    await runCommand(createCommand(), { rawArgs: ["codegen", "--cwd", root] });
};

describe("runtime configuration", () => {
    it("keeps the preloaded configuration when it changes before Vite starts", async () => {
        using project = createProject();
        const configFile = "custom.config.ts";

        const config = `export default {
            applicationId: "org.gtkx.production",
            codegen: false,
            $development: { applicationId: "org.gtkx.initial" },
        };`;

        project.write(configFile, config);
        project.write("src/index.ts", 'export { applicationId, resourceBasePath } from "virtual:gtkx-config";');

        const loadConfig = createConfigLoader({
            configFile,
            mode: "development",
            shouldWarnGraduatedFuture: false,
        });

        await loadConfig.load(project.root);
        project.write(configFile, config.replace("org.gtkx.initial", "org.gtkx.changed"));
        const entryPath = join(project.root, "src/index.ts");

        const server = await createServer({
            configFile: false,
            root: project.root,
            plugins: gtkxVitePlugins({ configFile, entryPath, mode: "development", loadConfig }),
            server: { middlewareMode: true, ws: false },
            appType: "custom",
        });

        try {
            const entry = await server.ssrLoadModule(entryPath);
            expect(entry.applicationId).toBe("org.gtkx.initial");
            expect(entry.resourceBasePath).toBe("/org/gtkx/initial");
        } finally {
            await server.close();
        }
    });

    it("keeps translations working in built and relocated deployment bundles", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises translated deployment",
                categories: ["Utility"],
                description: ["An application used to verify relocated translation catalogs."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        project.write("po/LINGUAS", "fr\nzh_CN\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));

        project.write(
            "src/message.ts",
            `import { t } from "@gtkx/i18n";
            const files = t("{{count}} file", { count: 2, defaultValue_one: "{{count}} file", defaultValue_other: "{{count}} files" });
            export const greeting = t("Hello, {{name}}!", { name: "Ada" }) + " " + files;`,
        );

        project.write(
            "src/index.ts",
            'const { greeting } = await import("./message.js"); console.log(greeting); process.exit(0);',
        );

        await runCommand(createCommand(), { rawArgs: ["build", "--cwd", project.root] });

        const runBundle = (path: string, env = frenchEnvironment) =>
            execFileSync(process.execPath, [path], {
                encoding: "utf8",
                env,
                timeout: 30_000,
            });

        expect(runBundle(join(project.root, "dist/bundle.mjs"))).toContain("Bonjour, Ada ! 2 fichiers");
        expect(runBundle(join(project.root, "dist/bundle.mjs"), chineseEnvironment)).toContain("Hello, Ada! 2 files");
        expect(runBundle(join(project.root, "dist/bundle.mjs"), unsupportedLocaleEnvironment)).toContain("Hello, Ada!");

        const translateName = (locale: string, name: string) =>
            project.write(
                `po/${locale}.po`,
                `${readFileSync(join(project.root, `po/${locale}.po`), "utf8")}\nmsgid "CLI Example"\nmsgstr "${name}"\n`,
            );

        const configPath = join(project.root, "gtkx.config.ts");

        project.write(
            "gtkx.config.ts",
            readFileSync(configPath, "utf8").replace("Exercises translated deployment", "Ships translated catalogs"),
        );

        translateName("fr", "CLI Example");
        translateName("zh_CN", "CLI 示例");

        await runCommand(createCommand(), {
            rawArgs: ["deploy", "--cwd", project.root, "--skip-build", "--print-manifests", "--target", "deb"],
        });

        const stage = join(project.root, "build", process.arch, "stage");
        const metainfo = readFileSync(join(stage, "share/metainfo/org.gtkx.example.metainfo.xml"), "utf8");

        expect(metainfo.match(/<name xml:lang="[^"]+">[^<]*<\/name>/g)?.toSorted()).toEqual([
            '<name xml:lang="fr">CLI Example</name>',
            '<name xml:lang="zh-Hans-CN">CLI 示例</name>',
        ]);

        expect(metainfo).toContain("<summary>Ships translated catalogs</summary>");
        const relocated = join(project.root, "relocated");
        cpSync(stage, relocated, { recursive: true });
        const [binary] = readdirSync(join(relocated, "lib"));

        if (binary === undefined) {
            throw new Error("Missing deployed application");
        }

        expect(runBundle(join(relocated, "lib", binary, "bundle.mjs"))).toContain("Bonjour, Ada !");
        const manifestPath = "dist/gtkx-schemas.json";
        const manifest = readFileSync(join(project.root, manifestPath), "utf8");
        project.write(manifestPath, manifest.replace(/"formatVersion":\s*6/, '"formatVersion":4'));

        await expect(
            runCommand(createCommand(), {
                rawArgs: ["deploy", "--cwd", project.root, "--skip-build", "--print-manifests", "--target", "deb"],
            }),
        ).rejects.toThrow();
    });

    it("translates a package's own translation domain in its Vitest run", async () => {
        using project = createProject({ applicationId: undefined });
        linkWorkspaceBindings(project.root);

        project.write(
            "package.json",
            JSON.stringify({
                name: "example-charts",
                version: "1.0.0",
                type: "module",
                gtkx: { translationDomain: "example-charts" },
            }),
        );

        project.write("po/LINGUAS", "fr\n");

        project.write(
            "po/fr.po",
            'msgid ""\nmsgstr ""\n"Language: fr\\n"\n"Content-Type: text/plain; charset=UTF-8\\n"\n\nmsgid "No data"\nmsgstr "Aucune donnée"\n',
        );

        mkdirSync(join(project.root, "locale/fr/LC_MESSAGES"), { recursive: true });

        execFileSync("msgfmt", [
            "--output-file",
            join(project.root, "locale/fr/LC_MESSAGES/example-charts.mo"),
            join(project.root, "po/fr.po"),
        ]);

        project.write(
            "tests/charts.test.ts",
            `import { t } from "@gtkx/i18n";
            import { expect, it } from "vitest";
            it("translates the package's messages", () => {
                expect(t("No data", { ns: "example-charts" })).toBe("Aucune donnée");
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default {
                plugins: [gtkx({ localeDir: "locale" })],
                test: { include: ["tests/*.test.ts"], env: ${JSON.stringify({ LANG: "fr_FR.UTF-8", LC_ALL: "fr_FR.UTF-8", LANGUAGE: "fr" })} },
            };`,
        );

        const runner = await createVitest({
            root: project.root,
            config: join(project.root, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }
    });

    it.each([
        ["shares the project's copy of @gtkx/testing with", "@gtkx/testing"],
        ["runs the tests of a project that has @gtkx/testing only through", "helpers"],
    ])("%s a linked package that has its own", async (_name, source) => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const installed = realpathSync(join(project.root, "node_modules/@gtkx/testing"));
        const copy = join(project.root, "packages/helpers/node_modules/@gtkx/testing");

        for (const entry of ["package.json", "dist"]) {
            cpSync(join(installed, entry), join(copy, entry), { recursive: true });
        }

        symlinkSync(join(installed, "node_modules"), join(copy, "node_modules"), "dir");
        symlinkSync("../packages/helpers", join(project.root, "node_modules/helpers"), "dir");

        if (source === "helpers") {
            rmSync(join(project.root, "node_modules/@gtkx/testing"));
        }

        project.write(
            "packages/helpers/package.json",
            JSON.stringify({ name: "helpers", version: "1.0.0", type: "module", exports: "./index.js" }),
        );

        project.write(
            "packages/helpers/index.js",
            `import { render } from "@gtkx/testing";
            export { getByText, screen } from "@gtkx/testing";
            export const renderWithProviders = (element, options) => render(element, options);`,
        );

        project.write(
            "tests/app.test.jsx",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            import { renderWithProviders } from "helpers";
            import { getByText, screen } from ${JSON.stringify(source)};
            import { expect, it } from "vitest";
            it("queries what the shared package renders", async () => {
                const queries = { getGreeting: (container) => getByText(container, "Hello") };
                const { getGreeting } = await renderWithProviders(<GtkLabel label="Hello" />, { queries });
                expect(getGreeting()).toBe(screen.getByText("Hello"));
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.jsx"] } };`,
        );

        const runner = await createVitest({
            root: project.root,
            config: join(project.root, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }
    });

    it("keeps two Vite projects' schema directories independent through shutdown", async () => {
        using first = createProject();
        using second = createProject();
        const schemaId = "org.gtkx.example";
        const schemaName = `${schemaId}.gschema.xml`;

        for (const [project, value] of [
            [first, "first"],
            [second, "second"],
        ] as const) {
            project.write(
                schemaName,
                `<schemalist><schema id="${schemaId}" path="/org/gtkx/example/">
                <key name="value" type="s"><default>'${value}'</default></key>
            </schema></schemalist>`,
            );

            project.write("src/index.ts", `export { default } from "../${schemaName}";`);
        }

        const open = (root: string) =>
            createServer({
                configFile: false,
                root,
                plugins: gtkx(),
                server: { middlewareMode: true, ws: false },
                appType: "custom",
            });

        const firstServer = await open(first.root);
        const secondServer = await open(second.root);

        const value = (server: typeof firstServer) => {
            const schemaDir = server.config.test?.env?.GSETTINGS_SCHEMA_DIR;

            if (typeof schemaDir !== "string") {
                throw new Error("Missing schema search path");
            }

            return execFileSync("gsettings", ["get", schemaId, "value"], {
                encoding: "utf8",
                env: { ...process.env, GSETTINGS_SCHEMA_DIR: schemaDir, GSETTINGS_BACKEND: "memory" },
            }).trim();
        };

        try {
            await firstServer.ssrLoadModule(join(first.root, "src/index.ts"));
            await secondServer.ssrLoadModule(join(second.root, "src/index.ts"));
            expect(value(firstServer)).toBe("'first'");
            expect(value(secondServer)).toBe("'second'");
            await firstServer.close();
            expect(value(secondServer)).toBe("'second'");
        } finally {
            await firstServer.close();
            await secondServer.close();
        }
    });

    it("stages the schemas and fonts of many Vite projects in one process without a listener leak warning", async () => {
        using project = createProject();

        project.write(
            "data/org.gtkx.example.gschema.xml",
            `<schemalist><schema id="org.gtkx.example" path="/org/gtkx/example/">
                <key name="value" type="s"><default>'app'</default></key>
            </schema></schemalist>`,
        );

        project.write("src/index.ts", 'export { default } from "../data/org.gtkx.example.gschema.xml";');
        const warnings: Error[] = [];
        const onWarning = (warning: Error) => warnings.push(warning);
        process.on("warning", onWarning);
        const servers: ViteDevServer[] = [];

        try {
            for (let index = 0; index < 6; index++) {
                servers.push(
                    await createServer({
                        configFile: false,
                        root: project.root,
                        plugins: gtkx(),
                        server: { middlewareMode: true, ws: false },
                        appType: "custom",
                    }),
                );
            }

            await setImmediate();
            expect(warnings.map((warning) => warning.name)).not.toContain("MaxListenersExceededWarning");
        } finally {
            process.off("warning", onWarning);
            await Promise.all(servers.map((server) => server.close()));
        }
    });

    it("compiles the schemas that only tests import before Vitest starts its workers", async () => {
        using project = createProject();

        const schema = (id: string, value: string) =>
            `<schemalist><schema id="${id}" path="/${id.replaceAll(".", "/")}/">
                <key name="value" type="s"><default>'${value}'</default></key>
            </schema></schemalist>`;

        project.write("data/org.gtkx.example.gschema.xml", schema("org.gtkx.example", "app"));
        project.write("tests/data/org.gtkx.example.fixture.gschema.xml", schema("org.gtkx.example.fixture", "fixture"));
        project.write("src/index.ts", 'export { default } from "../data/org.gtkx.example.gschema.xml";');

        project.write(
            "tests/settings.test.ts",
            'import schema from "./data/org.gtkx.example.fixture.gschema.xml";\nexport const id = schema.id;',
        );

        const server = await createServer({
            configFile: false,
            root: project.root,
            plugins: gtkx(),
            server: { middlewareMode: true, ws: false },
            appType: "custom",
        });

        const value = (schemaId: string) =>
            execFileSync("gsettings", ["get", schemaId, "value"], {
                encoding: "utf8",
                env: {
                    ...process.env,
                    GSETTINGS_SCHEMA_DIR: server.config.test?.env?.GSETTINGS_SCHEMA_DIR,
                    GSETTINGS_BACKEND: "memory",
                },
            }).trim();

        try {
            expect(value("org.gtkx.example.fixture")).toBe("'fixture'");
            expect(value("org.gtkx.example")).toBe("'app'");
        } finally {
            await server.close();
        }
    });

    it.each([
        { origin: "the application", directory: "src", specifier: "./org.gtkx.density.gschema.xml" },
        { origin: "a module alias", directory: "src", specifier: "#/org.gtkx.density.gschema.xml" },
        {
            origin: "an installed component library",
            directory: "node_modules/example-density",
            specifier: "./org.gtkx.density.gschema.xml",
        },
    ])(
        "finds the schema, summaries included, that $origin imports in a Vitest run",
        async ({ directory, specifier }) => {
            using project = createProject();
            linkWorkspaceBindings(project.root);

            project.write(
                "package.json",
                JSON.stringify({
                    name: "cli-example",
                    type: "module",
                    imports: { "#/*": "./src/*" },
                    dependencies: { "example-density": "1.0.0" },
                }),
            );

            project.write(
                "node_modules/example-density/package.json",
                JSON.stringify({
                    name: "example-density",
                    version: "1.0.0",
                    type: "module",
                    exports: "./index.js",
                    peerDependencies: { "@gtkx/react": "*" },
                }),
            );

            project.write(
                `${directory}/org.gtkx.density.gschema.xml`,
                exampleSchema("org.gtkx.density", "<default>'comfortable'</default><summary>Row density</summary>"),
            );

            project.write(`${directory}/index.js`, `export { default } from ${JSON.stringify(specifier)};`);

            project.write(
                "tests/early.ts",
                'import { SettingsSchemaSource } from "@gtkx/gi/gio";\nexport const source = SettingsSchemaSource.getDefault();',
            );

            project.write(
                "tests/density.test.ts",
                `import { source } from "./early.ts";
            import schema from "${directory === "src" ? "../src/index.js" : "example-density"}";
            import { expect, it } from "vitest";
            it("reads the key", () => {
                const key = source?.lookup(schema.id, true)?.getKey("value");
                expect(key?.getDefaultValue().getString()[0]).toBe("comfortable");
                expect(key?.getSummary()).toBe("Row density");
            });`,
            );

            project.write(
                "vitest.config.mjs",
                `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
            );

            const runner = await createVitest({
                root: project.root,
                config: join(project.root, "vitest.config.mjs"),
                watch: false,
                reporters: [],
            });

            try {
                const results = await runner.start();
                expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
            } finally {
                await runner.close();
            }
        },
    );

    it("keeps the schema of an installed component library while another schema loads", async () => {
        using project = createProject();

        project.write(
            "package.json",
            JSON.stringify({ name: "cli-example", type: "module", dependencies: { "example-density": "1.0.0" } }),
        );

        project.write(
            "node_modules/example-density/package.json",
            JSON.stringify({ name: "example-density", type: "module", peerDependencies: { "@gtkx/react": "*" } }),
        );

        project.write(
            "node_modules/example-density/dist/density.gschema.xml",
            exampleSchema("org.gtkx.example", "<default>'comfortable'</default>"),
        );

        project.write("node_modules/example-density/dist/index.js", 'import "./density.gschema.xml";');
        project.write("data/app.gschema.xml", exampleSchema("org.gtkx.app", "<default>'app'</default>"));
        project.write("src/index.ts", 'import "../data/app.gschema.xml";');

        await withSchemaServer(project.root, async (server, value) => {
            await server.ssrLoadModule(join(project.root, "src/index.ts"));
            expect(value()).toBe("'comfortable'");
        });
    });

    it("starts from a relative root beside files that cannot be read", async () => {
        using project = createProject();

        project.write(
            "data/org.gtkx.example.gschema.xml",
            exampleSchema("org.gtkx.example", "<default>'app'</default>"),
        );

        project.write("src/index.ts", 'export { default } from "../data/org.gtkx.example.gschema.xml";');
        project.write("scratch/unreadable.tmp", "");
        const scratch = join(project.root, "scratch");
        chmodSync(scratch, 0o444);

        try {
            await withSchemaServer(relative(process.cwd(), project.root), (_server, value) => {
                expect(value()).toBe("'app'");
            });
        } finally {
            chmodSync(scratch, 0o755);
        }
    });

    it("ignores missing and differing schemas that only unused modules import, but refuses to load a differing copy", async () => {
        using project = createProject();

        const schema = (value: string) =>
            `<schemalist><schema id="org.gtkx.example" path="/org/gtkx/example/">
                <key name="value" type="s"><default>'${value}'</default></key>
            </schema></schemalist>`;

        const entry = 'export { default } from "../data/org.gtkx.example.gschema.xml";';
        project.write("data/org.gtkx.example.gschema.xml", schema("app"));
        project.write("src/index.ts", entry);
        project.write("copy/data/org.gtkx.example.gschema.xml", schema("copy"));
        project.write("copy/src/index.ts", entry);
        project.write("copy/src/probe.ts", 'export { default } from "./gone.gschema.xml";');

        const server = await createServer({
            configFile: false,
            root: project.root,
            plugins: gtkx(),
            server: { middlewareMode: true, ws: false },
            appType: "custom",
        });

        const value = () =>
            execFileSync("gsettings", ["get", "org.gtkx.example", "value"], {
                encoding: "utf8",
                env: {
                    ...process.env,
                    GSETTINGS_SCHEMA_DIR: server.config.test?.env?.GSETTINGS_SCHEMA_DIR,
                    GSETTINGS_BACKEND: "memory",
                },
            }).trim();

        try {
            expect(value()).toBe("'app'");
            await server.ssrLoadModule(join(project.root, "src/index.ts"));
            expect(value()).toBe("'app'");
            await expect(server.ssrLoadModule(join(project.root, "copy/src/index.ts"))).rejects.toThrow();
            expect(value()).toBe("'app'");
        } finally {
            await server.close();
        }
    });

    it("compiles the app's schema beside unusable ones that only unused modules import, but refuses to load those", async () => {
        using project = createProject();

        const unusable = {
            backup: exampleSchema("org.gtkx.example", "<default>'backup'</default>"),
            malformed: "<schemalist><schema",
            rejected: exampleSchema("org.gtkx.rejected", ""),
            "same/org.gtkx.example": exampleSchema("org.gtkx.example", "<default>'same'</default>"),
            "same/rejected": exampleSchema("org.gtkx.rejected", ""),
        };

        for (const [name, content] of Object.entries(unusable)) {
            project.write(`data/copies/${name}.gschema.xml`, content);

            project.write(
                `src/unused/${name}.ts`,
                `import "${name.includes("/") ? "../" : ""}../../data/copies/${name}.gschema.xml";`,
            );
        }

        project.write(
            "data/org.gtkx.example.gschema.xml",
            exampleSchema("org.gtkx.example", "<default>'app'</default>"),
        );

        project.write("src/app.ts", 'import "../data/org.gtkx.example.gschema.xml";');
        project.write("src/index.ts", 'import "./app.js";');

        await withSchemaServer(project.root, async (server, value) => {
            expect(value()).toBe("'app'");
            await server.ssrLoadModule(join(project.root, "src/index.ts"));

            for (const name of Object.keys(unusable)) {
                await expect(server.ssrLoadModule(join(project.root, `src/unused/${name}.ts`))).rejects.toThrow();
                expect(value()).toBe("'app'");
            }
        });
    });

    it("compiles the schema a module loads in place of an unused one that declares its ID", async () => {
        using project = createProject();

        for (const name of ["loaded", "app"]) {
            project.write(
                `data/${name}.gschema.xml`,
                exampleSchema("org.gtkx.example", `<default>'${name}'</default>`),
            );
        }

        project.write("src/index.ts", 'import "../data/app.gschema.xml";');
        project.write("src/loaded.ts", 'import "../data/loaded.gschema.xml";');

        await withSchemaServer(project.root, async (server, value) => {
            await server.ssrLoadModule(join(project.root, "src/loaded.ts"));
            expect(value()).toBe("'loaded'");
            await expect(server.ssrLoadModule(join(project.root, "src/index.ts"))).rejects.toThrow();
        });
    });

    it.each([
        { reach: "a path alias", specifier: "#app", modules: "src/app" },
        { reach: "a workspace package", specifier: "@studio/ui", modules: "../../packages/ui/src" },
    ])(
        "compiles the schema that the entry reaches through $reach before an unused one",
        async ({ specifier, modules }) => {
            using project = createProject();
            const root = join(project.root, "apps/recipes");

            project.write(
                "apps/recipes/package.json",
                JSON.stringify({
                    name: "recipes",
                    type: "module",
                    imports: { "#app": "./src/app/index.ts" },
                    dependencies: { "@studio/ui": "*" },
                }),
            );

            project.write(
                "apps/recipes/gtkx.config.ts",
                'export default { applicationId: "org.gtkx.example", codegen: false };',
            );

            project.write(
                "packages/ui/package.json",
                JSON.stringify({
                    name: "@studio/ui",
                    type: "module",
                    exports: "./src/index.ts",
                    peerDependencies: { "@gtkx/react": "*" },
                }),
            );

            mkdirSync(join(project.root, "node_modules/@studio"), { recursive: true });
            symlinkSync("../../packages/ui", join(project.root, "node_modules/@studio/ui"), "dir");

            project.write(
                "apps/recipes/src/index.ts",
                `import type {} from "@studio/missing";\nimport "${specifier}";`,
            );

            project.write(
                "apps/recipes/src/a.gschema.xml",
                exampleSchema("org.gtkx.example", "<default>'unused'</default>"),
            );

            project.write("apps/recipes/src/unused.ts", 'import "./a.gschema.xml";');
            project.write(join("apps/recipes", modules, "index.ts"), 'import "./app.gschema.xml";');

            project.write(
                join("apps/recipes", modules, "app.gschema.xml"),
                exampleSchema("org.gtkx.example", "<default>'app'</default>"),
            );

            await withSchemaServer(root, (_server, value) => {
                expect(value()).toBe("'app'");
            });
        },
    );

    it("refuses to load a schema again once it declares the ID of another loaded one", async () => {
        using project = createProject();
        const entry = join(project.root, "src/index.ts");
        project.write("data/first.gschema.xml", exampleSchema("org.gtkx.first", "<default>'first'</default>"));
        project.write("data/second.gschema.xml", exampleSchema("org.gtkx.example", "<default>'second'</default>"));
        project.write("src/index.ts", 'import "../data/first.gschema.xml";\nimport "../data/second.gschema.xml";');

        await withSchemaServer(project.root, async (server, value) => {
            await server.ssrLoadModule(entry);
            project.write("data/first.gschema.xml", exampleSchema("org.gtkx.example", "<default>'first'</default>"));
            server.moduleGraph.invalidateAll();
            await expect(server.ssrLoadModule(entry)).rejects.toThrow();
            expect(value()).toBe("'second'");
        });
    });

    it("updates the import declarations for modules added, changed and removed while another does not parse", async () => {
        using project = createProject();
        const declarations = () => readFileSync(join(project.root, "node_modules/.gtkx/env.d.ts"), "utf8");
        const schemaTypes = join(project.root, "data/org.gtkx.example.gschema.d.xml.ts");
        project.write("broken.js", "function broken( {");

        project.write(
            "data/org.gtkx.example.gschema.xml",
            '<schemalist><schema id="org.gtkx.example" path="/org/gtkx/example/"/></schemalist>',
        );

        project.write("src/index.ts", 'export { default } from "./app.svg?icon=first";');

        const server = await createServer({
            configFile: false,
            root: project.root,
            plugins: gtkxVitePlugins({ mode: "development" }),
            server: { middlewareMode: true, ws: false },
            appType: "custom",
        });

        try {
            expect(declarations()).toContain("?icon=first");

            await expect
                .poll(
                    () => {
                        project.write("src/index.ts", 'export { default } from "./app.svg?icon=second";');

                        return declarations();
                    },
                    { interval: 500 },
                )
                .toContain("?icon=second");

            expect(declarations()).not.toContain("?icon=first");
            project.write("src/added.ts", 'export { default } from "../data/org.gtkx.example.gschema.xml";');
            await expect.poll(() => existsSync(schemaTypes)).toBe(true);
            rmSync(join(project.root, "src/added.ts"));
            await expect.poll(() => existsSync(schemaTypes)).toBe(false);
        } finally {
            await server.close();
        }
    });

    it("declares the asset imports of a workspace package's new module once Vite loads it", async () => {
        using project = createProject();
        const root = join(project.root, "apps/recipes");

        project.write(
            "apps/recipes/package.json",
            JSON.stringify({ name: "recipes", type: "module", dependencies: { "@studio/ui": "*" } }),
        );

        project.write(
            "apps/recipes/gtkx.config.ts",
            'export default { applicationId: "org.gtkx.example", codegen: false };',
        );

        project.write("apps/recipes/src/index.ts", "export {};");

        project.write(
            "packages/ui/package.json",
            JSON.stringify({ name: "@studio/ui", type: "module", peerDependencies: { "@gtkx/react": "*" } }),
        );

        project.write("packages/ui/src/index.ts", "export {};");
        mkdirSync(join(project.root, "node_modules/@studio"), { recursive: true });
        symlinkSync("../../packages/ui", join(project.root, "node_modules/@studio/ui"), "dir");

        const server = await createServer({
            configFile: false,
            root,
            plugins: gtkxVitePlugins({ mode: "development" }),
            server: { middlewareMode: true, ws: false },
            appType: "custom",
        });

        try {
            project.write(
                "packages/ui/src/star.svg",
                '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>',
            );

            project.write("packages/ui/src/star.ts", 'export const load = () => import("./star.svg?icon=star");');
            await server.ssrLoadModule(join(project.root, "packages/ui/src/star.ts"));

            await expect
                .poll(() => readFileSync(join(root, "node_modules/.gtkx/env.d.ts"), "utf8"))
                .toContain("?icon=star");
        } finally {
            await server.close();
        }
    });

    it("updates the import declarations at a save without listing the project folder again", async () => {
        using project = createProject();
        const declarations = () => readFileSync(join(project.root, "node_modules/.gtkx/env.d.ts"), "utf8");
        project.write("src/index.ts", 'export { default } from "./app.svg?icon=first";');

        const server = await createServer({
            configFile: false,
            root: project.root,
            plugins: gtkxVitePlugins({ mode: "development" }),
            server: { middlewareMode: true, ws: false, watch: { ignored: ["**/native/**"] } },
            appType: "custom",
        });

        const save = () => {
            project.write("src/index.ts", 'export { default } from "./app.svg?icon=second";');

            return declarations();
        };

        try {
            project.write("native/unwatched.ts", 'export { default } from "./app.svg?icon=unwatched";');
            await expect.poll(save, { interval: 500 }).toContain("?icon=second");
            expect(declarations()).not.toContain("?icon=unwatched");
        } finally {
            await server.close();
        }
    });

    it("lists the project folder once for all the projects of a Vitest start, and again for the next start", async () => {
        using project = createProject();
        const addedPath = join(project.root, "src/added.ts");
        const config = join(project.root, "vitest.config.mjs");
        const declarations = () => readFileSync(join(project.root, "node_modules/.gtkx/env.d.ts"), "utf8");
        project.write("src/index.ts", 'export { default } from "./app.svg?icon=listed";');

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            import { writeFileSync } from "node:fs";
            const source = 'export { default } from "./app.svg?icon=added";';
            const writer = { name: "writer", config: () => writeFileSync(${JSON.stringify(addedPath)}, source) };
            export default {
                plugins: [gtkx(), writer],
                test: { projects: ["unit", "ui"].map((name) => ({ extends: true, test: { name } })) },
            };`,
        );

        const start = async () => {
            const runner = await createVitest({ root: project.root, config, watch: false, reporters: [] });
            await runner.close();
        };

        await start();
        expect(declarations()).toContain("?icon=listed");
        expect(declarations()).not.toContain("?icon=added");
        await start();
        expect(declarations()).toContain("?icon=added");
    });

    it("lists the project folder again when a tool resolves the Vitest configuration without starting Vitest", async () => {
        using project = createProject();
        const declarations = () => readFileSync(join(project.root, "node_modules/.gtkx/env.d.ts"), "utf8");
        const resolve = () => resolveConfig({ configFile: false, root: project.root, plugins: gtkx() }, "serve");
        project.write("src/index.ts", 'export { default } from "./app.svg?icon=first";');
        await resolve();
        expect(declarations()).toContain("?icon=first");
        project.write("src/index.ts", 'export { default } from "./app.svg?icon=second";');
        await resolve();
        expect(declarations()).toContain("?icon=second");
    });

    it.each([
        { origin: "the plugin", config: "vitest.config.mjs" },
        { origin: "the root configuration of a workspace", config: "workspace.config.mjs" },
    ])("counts only the branches of a component's own source when $origin sets the filter", async ({ config }) => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        mkdirSync(join(project.root, "node_modules/@vitest"));

        symlinkSync(
            fileURLToPath(new URL("../node_modules/@vitest/coverage-v8", import.meta.url)),
            join(project.root, "node_modules/@vitest/coverage-v8"),
            "dir",
        );

        project.write(
            "src/list.tsx",
            `import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
            export const Greeting = ({ name }: { name: string }) => (
                <GtkBox>
                    <GtkLabel label={name} />
                </GtkBox>
            );
            export const List = ({ items, title }: { items: string[]; title: string }) => {
                const rows = [];
                for (const item of items) {
                    if (item === title) return null;
                    rows.push(<GtkLabel key={item} label={item} />);
                }
                return <GtkBox>{rows}</GtkBox>;
            };`,
        );

        project.write(
            "tests/list.test.tsx",
            `import { render } from "@gtkx/testing";
            import { expect, it } from "vitest";
            import { Greeting, List } from "../src/list.tsx";
            it("renders the rows", async () => {
                await render(<><Greeting name="Ada" /><List items={["one", "two"]} title="none" /></>);
                expect(true).toBe(true);
            });`,
        );

        const coverage = 'enabled: true, include: ["src/list.tsx"], reporter: ["json-summary"]';

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.tsx"], coverage: { ${coverage} } } };`,
        );

        project.write(
            "workspace.config.mjs",
            `import { ignoreCompilerNodes } from "@gtkx/cli/vitest-plugin";
            export default {
                test: {
                    projects: ["./vitest.config.mjs"],
                    coverage: { ${coverage}, ignoreNode: ignoreCompilerNodes },
                },
            };`,
        );

        const runner = await createVitest({
            root: project.root,
            config: join(project.root, config),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }

        const summary = JSON.parse(readFileSync(join(project.root, "coverage/coverage-summary.json"), "utf8")) as {
            total: { branches: { total: number; covered: number } };
        };

        expect(summary.total.branches).toMatchObject({ total: 2, covered: 1 });
    });

    it("reads only the saved file again for its messages", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");
        project.write("src/index.ts", 'import { t } from "@gtkx/i18n";\nexport const label = () => t("First");');

        project.write(
            "src/unwatched/other.ts",
            'import { t } from "@gtkx/i18n";\nexport const other = () => t("Kept");',
        );

        await withTranslatedServer(project.root, async (template) => {
            project.write(
                "src/unwatched/other.ts",
                'import { t } from "@gtkx/i18n";\nexport const other = () => t("Unread");',
            );

            const save = () => {
                project.write(
                    "src/index.ts",
                    'import { t } from "@gtkx/i18n";\nexport const label = () => t("Second");',
                );

                return template();
            };

            await expect.poll(save, { interval: 500 }).toContain('msgid "Second"');
            expect(template()).toContain('msgid "Kept"');
            expect(template()).not.toContain('msgid "First"');
            expect(template()).not.toContain('msgid "Unread"');
        });
    });

    it("keeps the messages equal to a full extraction while files are saved, broken, added and removed", async () => {
        using project = createProject();
        const titles = (first: string) => `export const TITLES = { first: "${first}", last: "Last" } as const;`;
        project.write("po/LINGUAS", "");
        project.write("src/titles.ts", titles("First"));

        project.write(
            "src/index.ts",
            `import { t } from "@gtkx/i18n";
import { TITLES } from "./titles.js";
export const title = (code: keyof typeof TITLES) => t(TITLES[code]);`,
        );

        project.write("src/removed.ts", 'import { t } from "@gtkx/i18n";\nexport const text = () => t("Removed");');

        await withTranslatedServer(project.root, async (template) => {
            expect(template()).toContain('msgid "First"');

            const save = () => {
                project.write("src/titles.ts", titles("Changed"));

                return template();
            };

            await expect.poll(save, { interval: 500 }).toContain('msgid "Changed"');
            expect(template()).not.toContain('msgid "First"');
            project.write("src/broken.ts", 'import { t } from "@gtkx/i18n";\nexport const text = () => t("Added"');
            rmSync(join(project.root, "src/removed.ts"));
            await setTimeout(500);
            project.write("src/broken.ts", 'import { t } from "@gtkx/i18n";\nexport const text = () => t("Added");');
            await expect.poll(template).toContain('msgid "Added"');
            await expect.poll(template).not.toContain('msgid "Removed"');
            const extracted = template();
            await extractWithCodegen(project.root);
            expect(template()).toBe(extracted);
        });
    });

    it("extracts the messages of a workspace package's new module once Vite loads it", async () => {
        using project = createProject();
        const root = join(project.root, "apps/recipes");

        project.write(
            "apps/recipes/package.json",
            JSON.stringify({ name: "recipes", type: "module", dependencies: { "@studio/ui": "*" } }),
        );

        project.write(
            "apps/recipes/gtkx.config.ts",
            'export default { applicationId: "org.gtkx.example", codegen: false };',
        );

        project.write("apps/recipes/po/LINGUAS", "");
        project.write("apps/recipes/src/index.ts", "export {};");

        project.write(
            "packages/ui/package.json",
            JSON.stringify({ name: "@studio/ui", type: "module", peerDependencies: { "@gtkx/i18n": "*" } }),
        );

        project.write("packages/ui/src/index.ts", "export {};");
        mkdirSync(join(project.root, "node_modules/@studio"), { recursive: true });
        symlinkSync("../../packages/ui", join(project.root, "node_modules/@studio/ui"), "dir");

        await withTranslatedServer(root, async (template, server) => {
            project.write(
                "packages/ui/src/star.ts",
                'import { t } from "@gtkx/i18n";\nexport const label = () => t("Star");',
            );

            await server.transformRequest(join(project.root, "packages/ui/src/star.ts"), { ssr: true });
            expect(template()).toContain('msgid "Star"');
        });
    });

    it("retains imported schema dependencies across process restarts during invalid edits", () => {
        using project = createProject();

        project.write(
            "base.gschema.xml",
            `<schemalist><schema id="org.gtkx.base">
                <key name="value" type="s"><default>'initial'</default></key>
            </schema></schemalist>`,
        );

        project.write(
            "alternate.gschema.xml",
            `<schemalist><schema id="org.gtkx.base">
                <key name="value" type="s"><default>'updated'</default></key>
                <key name="enabled" type="b"><default>true</default></key>
            </schema></schemalist>`,
        );

        project.write(
            "child.gschema.xml",
            '<schemalist><schema id="org.gtkx.child" path="/org/gtkx/child/" extends="org.gtkx.base"/></schemalist>',
        );

        project.write("src/index.ts", 'export { default } from "../child.gschema.xml";');
        const original = 'export { default } from "../base.gschema.xml";';
        const replacement = 'export { default } from "../alternate.gschema.xml";';
        project.write("src/base.ts", original);

        project.write(
            "start.mjs",
            `import { createServer } from ${JSON.stringify(import.meta.resolve("vite"))};
            import gtkx from ${JSON.stringify(new URL("../dist/vitest-plugin.js", import.meta.url).href)};
            import { execFileSync } from "node:child_process";
            const server = await createServer({
                configFile: false,
                root: process.argv[2],
                plugins: gtkx(),
                server: { middlewareMode: true, ws: false, watch: null },
                appType: "custom",
            });
            try {
                const schemaDir = server.config.test?.env?.GSETTINGS_SCHEMA_DIR;
                console.log(execFileSync("gsettings", ["get", "org.gtkx.child", "value"], {
                    encoding: "utf8",
                    env: { ...process.env, GSETTINGS_SCHEMA_DIR: schemaDir, GSETTINGS_BACKEND: "memory" },
                }).trim());
            } finally {
                await server.close();
            }`,
        );

        const start = () =>
            execFileSync(process.execPath, [join(project.root, "start.mjs"), project.root], {
                encoding: "utf8",
                timeout: 30_000,
            }).trim();

        const declarations = () => readFileSync(join(project.root, "node_modules/.gtkx/env.d.ts"), "utf8");
        expect(start()).toBe("'initial'");
        const initialDeclarations = declarations();
        project.write("src/base.ts", `${original} export const =`);
        expect(start()).toBe("'initial'");
        expect(declarations()).toBe(initialDeclarations);
        project.write("src/base.ts", replacement);
        expect(start()).toBe("'updated'");
        project.write("src/base.ts", `${replacement} export const =`);
        expect(start()).toBe("'updated'");
    });
});
