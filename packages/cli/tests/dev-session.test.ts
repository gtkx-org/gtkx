import { createMcpServer } from "@gtkx/mcp/server";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
    existsSync,
    mkdirSync,
    mkdtempDisposableSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    installedTool,
    invoke,
    withSession,
    withMcpClient,
    callTool,
    writeWidgetApp,
    startDevSession,
    stopWhenTestEnds,
} from "./invoke.js";
import { createProject, linkWorkspaceBindings, writeBehaviorsApp } from "./project.js";

const SCHEMA_PATH = "data/org.gtkx.example.gschema.xml";

const watchedInodes = (pid: string): Set<string> =>
    new Set(
        readdirSync(`/proc/${pid}/fdinfo`).flatMap((descriptor) =>
            Array.from(
                readFileSync(`/proc/${pid}/fdinfo/${descriptor}`, "utf8").matchAll(/^inotify wd:\S+ ino:(\S+)/gm),
                ([, inode = ""]) => inode,
            ),
        ),
    );

const readIfWritten = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

const linkUncachedGioModules = (directory: string) => {
    const installed = execFileSync(installedTool("pkg-config"), ["--variable=giomoduledir", "gio-2.0"], {
        encoding: "utf8",
    }).trim();

    mkdirSync(directory);

    for (const name of readdirSync(installed).filter((name) => name.endsWith(".so"))) {
        symlinkSync(join(installed, name), join(directory, name));
    }

    vi.stubEnv("GIO_MODULE_DIR", directory);
};

const frenchCatalog = (translation: string) =>
    readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8").replace("Bonjour", translation);

const writeFrenchApp = (project: ReturnType<typeof createProject>, launchesPath: string) => {
    linkWorkspaceBindings(project.root);
    vi.stubEnv("LANG", "fr_FR.UTF-8");
    vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
    vi.stubEnv("LANGUAGE", "fr");
    project.write("po/LINGUAS", "fr\n");
    project.write("po/fr.po", frenchCatalog("Bonjour"));

    project.write(
        "src/index.ts",
        `import { Application } from "@gtkx/gi/gio";
        import { t } from "@gtkx/i18n";
        import { applicationId } from "virtual:gtkx-config";
        import { appendFileSync } from "node:fs";
        export const application = new Application({ applicationId });
        application.setDefault();
        application.register(null);
        application.hold();
        appendFileSync(${JSON.stringify(launchesPath)}, t("Hello, {{name}}!", { name: "Ada" }) + "\\n");`,
    );
};

const saveAfterCompile = (directory: string, path: string, content: string, call: number) => {
    const calls = join(directory, "calls");
    const saved = join(directory, "saved.po");
    writeFileSync(saved, content);

    writeFileSync(
        join(directory, "msgfmt"),
        [
            "#!/bin/sh",
            `"${installedTool("msgfmt")}" "$@"`,
            "status=$?",
            `echo call >> "${calls}"`,
            `if [ "$(wc -l < "${calls}")" = ${String(call)} ]; then cat "${saved}" > "${path}"; fi`,
            'exit "$status"',
        ].join("\n"),
        { mode: 0o755 },
    );

    vi.stubEnv("PATH", `${directory}:${process.env.PATH ?? ""}`);
};

const schemaWithDefault = (value: string) =>
    `<schemalist><schema id="org.gtkx.example" path="/org/gtkx/example/">
        <key name="value" type="s"><default>'${value}'</default></key>
    </schema><schema id="org.gtkx.example.recent">
        <key name="count" type="i"><default>0</default></key>
    </schema></schemalist>`;

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("gtkx dev sessions", () => {
    it("preserves arguments, configuration, translations and MCP across headless dev restarts", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.txt");
        const argumentsPath = join(project.root, "arguments.json");
        const resourcesPath = join(project.root, "resources.json");
        const applicationArgs = ["--example", "a value", "--config=app-owned"];
        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));
        vi.stubEnv("LANG", "fr_FR.UTF-8");
        vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
        vi.stubEnv("LANGUAGE", "fr");

        const application = (revision: string) => `import { Application } from "@gtkx/gi/gio";
            import { t } from "@gtkx/i18n";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(argumentsPath)}, JSON.stringify(process.argv.slice(2)));
            writeFileSync(${JSON.stringify(resourcesPath)}, JSON.stringify(process.getActiveResourcesInfo()));
            writeFileSync(${JSON.stringify(readyPath)}, ${JSON.stringify(revision)} + ":" + applicationId + ":" + t("Hello, {{name}}!", { name: "Ada" }));`;

        project.write("src/index.ts", application("initial"));
        project.write("custom.config.ts", readFileSync(join(project.root, "gtkx.config.ts"), "utf8"));
        project.write("gtkx.config.ts", 'export default { applicationId: "org.gtkx.unselected", codegen: false };');
        vi.stubEnv("GTKX_MCP_SOCKET_PATH", undefined);
        vi.stubEnv("XDG_RUNTIME_DIR", project.root);
        const [clientTransport, transport] = InMemoryTransport.createLinkedPair();

        const server = createMcpServer({
            transport,
            socketPath: join(project.root, "gtkx-mcp.sock"),
            version: "1.0.0",
        });

        const client = new Client({ name: "dev-session-test", version: "1.0.0" });

        try {
            await server.start();
            await client.connect(clientTransport);

            const output = await withSession(
                { name: "dev", args: ["--config", "custom.config.ts"], applicationArgs },
                project.root,
                readyPath,
                async () => {
                    expect(readFileSync(readyPath, "utf8")).toBe("initial:org.gtkx.example:Bonjour, Ada !");
                    expect(JSON.parse(readFileSync(argumentsPath, "utf8"))).toEqual(applicationArgs);
                    expect(process.env.GTKX_MCP_SOCKET_PATH).toBeUndefined();
                    expect(JSON.parse(readFileSync(resourcesPath, "utf8"))).not.toContain("TCPServerWrap");

                    const apps = await client.callTool({
                        name: "gtkx_list_apps",
                        arguments: { waitForApps: true, timeout: 30_000 },
                    });

                    expect(JSON.stringify(apps)).toContain("org.gtkx.example");
                    project.write("src/index.ts", application("updated"));

                    await expect
                        .poll(() => readFileSync(readyPath, "utf8"))
                        .toBe("updated:org.gtkx.example:Bonjour, Ada !");

                    const configPath = join(project.root, "custom.config.ts");

                    project.write(
                        "custom.config.ts",
                        readFileSync(configPath, "utf8").replace("org.gtkx.example", "org.gtkx.reloaded"),
                    );

                    await expect
                        .poll(() => readFileSync(readyPath, "utf8"))
                        .toBe("updated:org.gtkx.reloaded:Bonjour, Ada !");

                    expect(JSON.parse(readFileSync(argumentsPath, "utf8"))).toEqual(applicationArgs);

                    await expect
                        .poll(async () => JSON.stringify(await client.callTool({ name: "gtkx_list_apps" })))
                        .toContain("org.gtkx.reloaded");
                },
            );

            expect(output).toContain("custom.config.ts changed");
            expect(output).not.toContain("regenerating bindings");
        } finally {
            await client.close();
            await server.stop();
        }
    });

    it("keeps the production translation domain and program name under a development application ID", async () => {
        using project = createProject({ codegen: true, $development: { applicationId: "org.gtkx.example.Devel" } });
        const readyPath = join(project.root, "ready.txt");
        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));
        vi.stubEnv("LANG", "fr_FR.UTF-8");
        vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
        vi.stubEnv("LANGUAGE", "fr");

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { getPrgname } from "@gtkx/gi/glib";
            import { t } from "@gtkx/i18n";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, [applicationId, getPrgname(), t("Hello, {{name}}!", { name: "Ada" })].join(":"));`,
        );

        await withSession("dev", project.root, readyPath, () => Promise.resolve());
        expect(readFileSync(readyPath, "utf8")).toBe("org.gtkx.example.Devel:example:Bonjour, Ada !");

        expect(readdirSync(join(project.root, "po")).toSorted()).toEqual([
            "LINGUAS",
            "POTFILES.in",
            "fr.po",
            "org.gtkx.example.pot",
        ]);
    });

    it("registers element behaviors from a module the entry imports before @gtkx/react", async () => {
        using project = createProject({ elements: { behaviors: "./src/elements.ts" } });
        const readyPath = join(project.root, "ready.txt");
        writeBehaviorsApp(project, `(labels) => writeFileSync(${JSON.stringify(readyPath)}, labels)`);
        await withSession("dev", project.root, readyPath, () => Promise.resolve());
        expect(readFileSync(readyPath, "utf8")).toBe("Mon,Tue");
    });

    it("registers element behaviors for an app that the entry imports dynamically", async () => {
        using project = createProject({ elements: { behaviors: "./src/elements.ts" } });
        const readyPath = join(project.root, "ready.txt");
        writeBehaviorsApp(project, `(labels) => writeFileSync(${JSON.stringify(readyPath)}, labels)`);
        renameSync(join(project.root, "src/index.tsx"), join(project.root, "src/main.tsx"));
        project.write("src/index.tsx", 'await import("./main.js");');
        await withSession("dev", project.root, readyPath, () => Promise.resolve());
        expect(readFileSync(readyPath, "utf8")).toBe("Mon,Tue");
    });

    it("translates the messages of a workspace package and extracts them again when it is saved in dev", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const app = join(project.root, "workspace/apps/recipes");
        const readyPath = join(project.root, "ready.txt");
        const greeting = "workspace/packages/ui/src/index.ts";

        const greet = (message: string) =>
            `import { t } from "@gtkx/i18n";\nexport const greet = (name: string): string => t(${JSON.stringify(message)}, { name });`;

        project.write(
            "workspace/apps/recipes/package.json",
            JSON.stringify({ name: "recipes", type: "module", dependencies: { "@studio/ui": "*" } }),
        );

        project.write(
            "workspace/apps/recipes/gtkx.config.ts",
            'export default { applicationId: "org.gtkx.example", codegen: false, agents: { reference: false, rules: false } };',
        );

        project.write("workspace/apps/recipes/po/LINGUAS", "fr\n");

        project.write(
            "workspace/apps/recipes/po/fr.po",
            readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"),
        );

        project.write(
            "workspace/packages/ui/package.json",
            JSON.stringify({
                name: "@studio/ui",
                type: "module",
                exports: "./src/index.ts",
                peerDependencies: { "@gtkx/i18n": "*", "@gtkx/react": "*" },
            }),
        );

        project.write(greeting, greet("Hello, {{name}}!"));
        mkdirSync(join(project.root, "workspace/node_modules/@studio"), { recursive: true });
        symlinkSync("../../packages/ui", join(project.root, "workspace/node_modules/@studio/ui"), "dir");

        project.write(
            "workspace/apps/recipes/src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { greet } from "@studio/ui";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, greet("Ada"));`,
        );

        vi.stubEnv("LANG", "fr_FR.UTF-8");
        vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
        vi.stubEnv("LANGUAGE", "fr");

        await withSession("dev", app, readyPath, async () => {
            expect(readFileSync(readyPath, "utf8")).toBe("Bonjour, Ada !");
            project.write(greeting, greet("Goodbye, {{name}}!"));

            await expect
                .poll(() => readFileSync(join(app, "po/org.gtkx.example.pot"), "utf8"))
                .toContain('#: ../../packages/ui/src/index.ts:2\nmsgid "Goodbye, {{name}}!"');
        });
    });

    it("restarts for the saved catalog of a workspace library, and updates the library's translation types", async () => {
        using project = createProject();
        const launchPath = join(project.root, "launch.json");
        writeFrenchApp(project, join(project.root, "launches.txt"));

        project.write(
            "package.json",
            JSON.stringify({ name: "cli-example", type: "module", dependencies: { "example-charts": "*" } }),
        );

        project.write(
            "packages/charts/package.json",
            JSON.stringify({
                name: "example-charts",
                type: "module",
                exports: "./src/index.ts",
                gtkx: { translationDomain: "example-charts" },
                peerDependencies: { "@gtkx/i18n": "*" },
            }),
        );

        project.write("packages/charts/po/LINGUAS", "fr\n");
        project.write("packages/charts/po/fr.po", frenchCatalog("Bonjour"));

        project.write(
            "packages/charts/src/index.ts",
            `import { t } from "@gtkx/i18n";
            export const greet = (name: string): string => t("Hello, {{name}}!", { ns: "example-charts", name });`,
        );

        symlinkSync("../packages/charts", join(project.root, "node_modules/example-charts"), "dir");

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { greet } from "example-charts";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(launchPath)}, JSON.stringify({ greeting: greet("Ada"), pid: process.pid }));`,
        );

        const readLaunch = () => JSON.parse(readFileSync(launchPath, "utf8")) as { greeting: string; pid: number };

        await withSession("dev", project.root, launchPath, async () => {
            expect(readLaunch().greeting).toBe("Bonjour, Ada !");
            project.write("packages/charts/po/fr.po", frenchCatalog("Salut"));
            await expect.poll(() => readLaunch().greeting).toBe("Salut, Ada !");
            project.write("packages/charts/po/fr.po", frenchCatalog("Salut"));

            project.write(
                "packages/charts/src/legend.ts",
                'import { t } from "@gtkx/i18n";\nexport const legend = (): string => t("Legend", { ns: "example-charts" });',
            );

            await expect
                .poll(() =>
                    readFileSync(join(project.root, "packages/charts/node_modules/.gtkx/i18n-resources.d.ts"), "utf8"),
                )
                .toContain('"Legend"');

            expect(existsSync(`/proc/${String(readLaunch().pid)}`)).toBe(true);
        });
    });

    it("shows a library's translations only in the languages that the application lists, as the built app does", async () => {
        using project = createProject();
        const textPath = join(project.root, "text.txt");

        const catalog = (translation: string) =>
            `msgid ""\nmsgstr "Content-Type: text/plain; charset=UTF-8\\n"\n\nmsgid "No data"\nmsgstr "${translation}"\n`;

        vi.stubEnv("LANG", "fr_FR.UTF-8");
        vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
        vi.stubEnv("LANGUAGE", "fr");
        linkUncachedGioModules(join(project.root, "gio-modules"));

        writeWidgetApp(
            project,
            join(project.root, "ready.txt"),
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            import { useNoData } from "example-charts";
            import { writeFileSync } from "node:fs";
            export const Content = () => (
                <GtkLabel
                    label={useNoData()}
                    onMap={(label) => {
                        writeFileSync(${JSON.stringify(textPath)}, label.label);
                        if (process.env.NODE_ENV === "production") process.exit(0);
                    }}
                />
            );`,
        );

        project.write(
            "package.json",
            JSON.stringify({ name: "cli-example", type: "module", dependencies: { "example-charts": "1.0.0" } }),
        );

        project.write("po/LINGUAS", "de\n");
        project.write("po/de.po", catalog("Keine Daten"));

        project.write(
            "node_modules/example-charts/package.json",
            JSON.stringify({
                name: "example-charts",
                version: "1.0.0",
                type: "module",
                exports: "./index.js",
                gtkx: { translationDomain: "example-charts" },
                peerDependencies: { "@gtkx/i18n": "*" },
            }),
        );

        project.write("node_modules/example-charts/po/LINGUAS", "fr\n");
        project.write("node_modules/example-charts/po/fr.po", catalog("Aucune donnée"));

        project.write(
            "node_modules/example-charts/index.js",
            `import { useTranslation } from "@gtkx/i18n";
            export const useNoData = () => {
                const { t } = useTranslation("example-charts");
                return t("No data");
            };`,
        );

        const texts: string[] = [];

        const readText = () => {
            texts.push(readFileSync(textPath, "utf8"));
            rmSync(textPath);

            return Promise.resolve();
        };

        await withSession("dev", project.root, textPath, readText);
        await withSession({ name: "dev", args: ["--devtools"] }, project.root, textPath, readText);
        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
            await readText();
        } finally {
            stopDisplay();
        }

        expect(texts).toEqual(["No data", "No data", "No data"]);
    });

    it("restarts for a saved schema beside unused modules that do not parse or import unusable ones, but not while the schema is missing", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const schemaPath = "data/org.gtkx.example.gschema.xml";
        const launchesPath = join(project.root, "launches.txt");
        const readyPath = join(project.root, "ready.txt");

        const schema = (value: string) =>
            `<schemalist><schema id="org.gtkx.example" path="/org/gtkx/example/">
                <key name="value" type="s"><default>'${value}'</default></key>
            </schema></schemalist>`;

        const launches = () => readFileSync(launchesPath, "utf8").length;
        vi.stubEnv("GSETTINGS_BACKEND", "memory");
        project.write(schemaPath, schema("first"));
        project.write("src/broken.ts", "function broken( {");
        project.write("data/malformed.gschema.xml", "<schemalist><schema");
        project.write("data/org.gtkx.backup.gschema.xml", schema("backup"));

        project.write(
            "src/unused.ts",
            'import "../data/malformed.gschema.xml";\nimport "../data/org.gtkx.backup.gschema.xml";',
        );

        project.write(
            "src/launch.ts",
            `import { SettingsSchemaSource } from "@gtkx/gi/gio";
            import { appendFileSync } from "node:fs";
            SettingsSchemaSource.getDefault();
            appendFileSync(${JSON.stringify(launchesPath)}, ".");`,
        );

        project.write(
            "src/index.ts",
            `import "./launch.ts";
            import schema from "../${schemaPath}";
            import { Application, Settings } from "@gtkx/gi/gio";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, new Settings({ schemaId: schema.id }).getString("value"));`,
        );

        await withSession("dev", project.root, readyPath, async () => {
            expect(readFileSync(readyPath, "utf8")).toBe("first");
            project.write(schemaPath, schema("second"));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("second");
            const launched = launches();
            rmSync(join(project.root, schemaPath));
            await setTimeout(1000);
            project.write(schemaPath, schema("third"));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("third");
            expect(launches()).toBe(launched + 1);
        });
    });

    it("reads GTK's settings schemas from Glitter on a system without them", async () => {
        using project = createProject({ glitter: true, settingsSchemas: ["org.gtk.gtk4.Settings.FileChooser"] });
        linkWorkspaceBindings(project.root);
        vi.stubEnv("XDG_DATA_DIRS", join(project.root, "share"));
        const readyPath = join(project.root, "ready.txt");

        project.write(
            "src/index.ts",
            `import { readSetting } from "@gtkx/react/settings";
            import fileChooser from "gsettings:org.gtk.gtk4.Settings.FileChooser";
            import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(readyPath)}, String(readSetting(fileChooser, "sort-directories-first")));`,
        );

        await withSession("dev", project.root, readyPath, () => {
            expect(readFileSync(readyPath, "utf8")).toBe("true");

            return Promise.resolve();
        });
    });

    it("keeps the settings a headless session wrote when the application starts again, and drops them with the session", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const launchesPath = join(project.root, "launches.txt");
        const launches = () => readIfWritten(launchesPath).trimEnd().split("\n");
        project.write(SCHEMA_PATH, schemaWithDefault("default"));

        project.write(
            "src/index.tsx",
            `import * as Gio from "@gtkx/gi/gio";
            import { GtkApplication, GtkApplicationWindow } from "@gtkx/jsx/gtk";
            import { createRoot, relaunch } from "@gtkx/react";
            import { readSetting, writeSetting } from "@gtkx/react/settings";
            import { appendFileSync } from "node:fs";
            import { useEffect } from "react";
            import schema from "../${SCHEMA_PATH}";
            const recent = Gio.Settings.newWithPath("org.gtkx.example.recent", "/org/gtkx/example/recent/1/");
            const Write = () => {
                useEffect(() => {
                    const value = readSetting(schema, "value");
                    appendFileSync(${JSON.stringify(launchesPath)}, value + " " + recent.getInt("count") + "\\n");
                    if (process.env.RELAUNCHED === undefined) {
                        process.env.RELAUNCHED = "1";
                        writeSetting(schema, "value", "written");
                        recent.delay();
                        recent.setInt("count", 7);
                        recent.apply();
                        relaunch();
                    }
                }, []);
                return null;
            };
            createRoot().render(
                <GtkApplication applicationId="org.gtkx.example">
                    <GtkApplicationWindow><Write /></GtkApplicationWindow>
                </GtkApplication>,
            );`,
        );

        const session = startDevSession(project.root);
        await expect.poll(launches).toEqual(["default 0", "written 7"]);
        project.write(SCHEMA_PATH, schemaWithDefault("changed"));
        await expect.poll(launches).toEqual(["default 0", "written 7", "written 7"]);
        await session.stop();
        rmSync(launchesPath);
        startDevSession(project.root);
        await expect.poll(launches).toEqual(["changed 0"]);
    });

    it("prints the schema that restarts the application when it is saved, imported or no longer imported", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const addedPath = "data/org.gtkx.added.gschema.xml";
        const launchesPath = join(project.root, "launches.txt");
        const launches = () => readIfWritten(launchesPath).length;
        project.write(SCHEMA_PATH, schemaWithDefault("first"));
        project.write(addedPath, '<schemalist><schema id="org.gtkx.added" path="/org/gtkx/added/"/></schemalist>');
        project.write("src/schemas.ts", `import "../${SCHEMA_PATH}";`);

        project.write(
            "src/index.ts",
            `import "./schemas.ts";
            import { Application } from "@gtkx/gi/gio";
            import { applicationId } from "virtual:gtkx-config";
            import { appendFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            appendFileSync(${JSON.stringify(launchesPath)}, ".");`,
        );

        const session = startDevSession(project.root);
        await expect.poll(launches).toBe(1);
        project.write(SCHEMA_PATH, schemaWithDefault("second"));
        await expect.poll(launches).toBe(2);
        project.write("src/schemas.ts", `import "../${SCHEMA_PATH}";\nimport "../${addedPath}";`);
        await expect.poll(launches).toBe(3);
        project.write("src/schemas.ts", `import "../${SCHEMA_PATH}";`);
        await expect.poll(launches).toBe(4);
        await session.stop();
        const [saved, added, dropped] = session.output().split("Restarting dev runner");
        expect(saved).toContain(join(project.root, SCHEMA_PATH));
        expect(added).toContain(join(project.root, addedPath));
        expect(dropped).toContain(join(project.root, addedPath));
    });

    it("starts with the schema that the entry reaches through a path alias and a workspace package beside an unused one", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const app = join(project.root, "workspace/apps/recipes");
        const readyPath = join(project.root, "ready.txt");

        const schema = (value: string) =>
            `<schemalist><schema id="org.gtkx.example" path="/org/gtkx/example/">
                <key name="value" type="s"><default>'${value}'</default></key>
            </schema></schemalist>`;

        vi.stubEnv("GSETTINGS_BACKEND", "memory");

        project.write(
            "workspace/apps/recipes/package.json",
            JSON.stringify({
                name: "recipes",
                type: "module",
                imports: { "#settings": "./src/settings.ts" },
                dependencies: { "@studio/ui": "*" },
            }),
        );

        project.write(
            "workspace/apps/recipes/gtkx.config.ts",
            'export default { applicationId: "org.gtkx.example", codegen: false, agents: { reference: false, rules: false } };',
        );

        project.write(
            "workspace/packages/ui/package.json",
            JSON.stringify({
                name: "@studio/ui",
                type: "module",
                exports: "./src/index.ts",
                peerDependencies: { "@gtkx/react": "*" },
            }),
        );

        project.write("workspace/packages/ui/src/app.gschema.xml", schema("app"));
        project.write("workspace/packages/ui/src/index.ts", 'export { default } from "./app.gschema.xml";');
        mkdirSync(join(project.root, "workspace/node_modules/@studio"), { recursive: true });
        symlinkSync("../../packages/ui", join(project.root, "workspace/node_modules/@studio/ui"), "dir");
        project.write("workspace/apps/recipes/src/a.gschema.xml", schema("unused"));
        project.write("workspace/apps/recipes/src/unused.ts", 'import "./a.gschema.xml";');

        project.write(
            "workspace/apps/recipes/src/early.ts",
            'import { SettingsSchemaSource } from "@gtkx/gi/gio";\nSettingsSchemaSource.getDefault();',
        );

        project.write("workspace/apps/recipes/src/settings.ts", 'export { default } from "@studio/ui";');

        project.write(
            "workspace/apps/recipes/src/index.ts",
            `import "./early.ts";
            import schema from "#settings";
            import { Application, Settings } from "@gtkx/gi/gio";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, new Settings({ schemaId: schema.id }).getString("value"));`,
        );

        await withSession("dev", app, readyPath, () => Promise.resolve());
        expect(readFileSync(readyPath, "utf8")).toBe("app");
    });

    it("starts with the schemas of an installed component library and of a module alias", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.txt");

        const schema = (id: string, value: string) =>
            `<schemalist><schema id="${id}" path="/${id.replaceAll(".", "/")}/">
                <key name="value" type="s"><default>'${value}'</default><summary>Holds ${value}</summary></key>
            </schema></schemalist>`;

        vi.stubEnv("GSETTINGS_BACKEND", "memory");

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

        project.write("node_modules/example-density/density.gschema.xml", schema("org.gtkx.density", "density"));
        project.write("node_modules/example-density/index.js", 'export { default } from "./density.gschema.xml";');
        project.write("src/aliased.gschema.xml", schema("org.gtkx.aliased", "aliased"));

        project.write(
            "src/early.ts",
            'import { SettingsSchemaSource } from "@gtkx/gi/gio";\nexport const source = SettingsSchemaSource.getDefault();',
        );

        project.write(
            "src/index.ts",
            `import { source } from "./early.ts";
            import density from "example-density";
            import aliased from "#/aliased.gschema.xml";
            import { Application } from "@gtkx/gi/gio";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            const summaries = [density, aliased].map(({ id }) => source?.lookup(id, true)?.getKey("value").getSummary());
            writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify(summaries));`,
        );

        await withSession("dev", project.root, readyPath, () => Promise.resolve());
        expect(JSON.parse(readFileSync(readyPath, "utf8"))).toEqual(["Holds density", "Holds aliased"]);
    });

    it("keeps the dev session through malformed catalogs added while it runs", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const catalog = readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8");
        vi.stubEnv("LANG", "fr_FR.UTF-8");
        vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
        vi.stubEnv("LANGUAGE", "fr");

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { t } from "@gtkx/i18n";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, t("Hello, {{name}}!", { name: "Ada" }));`,
        );

        await withSession("dev", project.root, readyPath, async () => {
            expect(readFileSync(readyPath, "utf8")).toBe("Hello, Ada!");
            project.write("po/fr.po", `${catalog}\nmsgid "Unterminated\n`);
            project.write("po/LINGUAS", "fr\n");
            await expect.poll(() => existsSync(join(project.root, "po/org.gtkx.example.pot"))).toBe(true);
            project.write("po/fr.po", catalog);
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("Bonjour, Ada !");
        });
    });

    it.each([
        { name: "catalog", path: "po/fr.po", broken: "", repaired: frenchCatalog("Salut") },
        { name: "schema", path: SCHEMA_PATH, broken: "<schemalist>", repaired: schemaWithDefault("repaired") },
    ])(
        "keeps the application when another file asks for a restart while a $name is broken",
        async ({ path, broken, repaired }) => {
            using project = createProject();
            linkWorkspaceBindings(project.root);
            const launchesPath = join(project.root, "launches.txt");
            const launches = () => readIfWritten(launchesPath).split("\n").slice(0, -1);
            project.write("po/LINGUAS", "fr\n");
            project.write("po/fr.po", frenchCatalog("Bonjour"));
            project.write(SCHEMA_PATH, schemaWithDefault("first"));

            project.write(
                "src/index.ts",
                `import "../${SCHEMA_PATH}";
                import { Application } from "@gtkx/gi/gio";
                import { applicationId } from "virtual:gtkx-config";
                import { appendFileSync } from "node:fs";
                export const application = new Application({ applicationId });
                application.setDefault();
                application.register(null);
                application.hold();
                appendFileSync(${JSON.stringify(launchesPath)}, process.pid + "\\n");`,
            );

            const session = startDevSession(project.root);
            await expect.poll(launches).toHaveLength(1);
            project.write(path, broken);
            await expect.poll(session.output).toContain("keeping the current application");
            project.write(".env", "EXAMPLE=1");

            await expect
                .poll(() => session.output().split("Server config changed")[1])
                .toContain(join(project.root, path));

            expect(existsSync(`/proc/${launches().join()}`)).toBe(true);
            project.write(path, repaired);
            await expect.poll(launches).toHaveLength(2);
            await session.stop();
        },
    );

    it("waits for a change when a catalog breaks while the application restarts", async () => {
        using project = createProject();
        using tools = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-tools-"));
        const launchesPath = join(project.root, "launches.txt");
        writeFrenchApp(project, launchesPath);
        saveAfterCompile(tools.path, join(project.root, "po/fr.po"), "", 2);
        const session = startDevSession(project.root);
        await expect.poll(() => readIfWritten(launchesPath)).toBe("Bonjour, Ada !\n");
        project.write("po/fr.po", frenchCatalog("Salut"));
        await expect.poll(session.output).toContain("Waiting for a change");
        project.write("po/fr.po", frenchCatalog("Coucou"));
        await expect.poll(() => readIfWritten(launchesPath)).toBe("Bonjour, Ada !\nCoucou, Ada !\n");
        await session.stop();
    });

    it("loads a catalog that is saved while the application restarts", async () => {
        using project = createProject();
        using tools = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-tools-"));
        const launchesPath = join(project.root, "launches.txt");
        writeFrenchApp(project, launchesPath);
        saveAfterCompile(tools.path, join(project.root, "po/fr.po"), frenchCatalog("Coucou"), 3);
        const session = startDevSession(project.root);
        await expect.poll(() => readIfWritten(launchesPath)).toBe("Bonjour, Ada !\n");
        project.write("po/fr.po", frenchCatalog("Salut"));
        await expect.poll(() => readIfWritten(launchesPath)).toMatch(/Coucou, Ada !\n$/);
        await session.stop();
    });

    it.each([
        {
            name: "environment file",
            path: ".env",
            content: (value: string) => `VITE_VALUE=${value}`,
            read: "import.meta.env.VITE_VALUE",
        },
        {
            name: "schema",
            path: SCHEMA_PATH,
            content: schemaWithDefault,
            read: 'new Settings({ schemaId: "org.gtkx.example" }).getString("value")',
        },
        {
            name: "font import",
            path: "src/value.ts",
            content: (value: string) =>
                value === "first" ? 'export default "first";' : 'export { default } from "../data/probe.ttf?font";',
            read: 'value.replace("GTKX Probe", "second")',
        },
    ])("loads the $name that is saved while the application starts", async ({ path, content, read }) => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const launchesPath = join(project.root, "launches.txt");
        const savedPath = join(project.root, "saved.txt");
        const targetPath = join(project.root, path);
        vi.stubEnv("GSETTINGS_BACKEND", "memory");
        project.write("data/probe.ttf", readFileSync(new URL("fixtures/probe.ttf", import.meta.url)));
        project.write("src/value.ts", "export default undefined;");
        project.write(SCHEMA_PATH, schemaWithDefault("first"));
        project.write(path, content("first"));

        project.write(
            "gtkx.config.ts",
            `import { existsSync, writeFileSync } from "node:fs";
            const saveOnce = {
                name: "save-once",
                configResolved() {
                    if (existsSync(${JSON.stringify(savedPath)})) return;
                    writeFileSync(${JSON.stringify(savedPath)}, "saved");
                    writeFileSync(${JSON.stringify(targetPath)}, ${JSON.stringify(content("second"))});
                },
            };
            export default {
                applicationId: "org.gtkx.example",
                codegen: false,
                agents: { reference: false, rules: false },
                vite: { plugins: [saveOnce] },
            };`,
        );

        project.write(
            "src/launch.ts",
            'import { SettingsSchemaSource } from "@gtkx/gi/gio";\nSettingsSchemaSource.getDefault();',
        );

        project.write(
            "src/index.ts",
            `import "./launch.ts";
            import value from "./value.ts";
            import "../${SCHEMA_PATH}";
            import { Application, Settings } from "@gtkx/gi/gio";
            import { applicationId } from "virtual:gtkx-config";
            import { appendFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            appendFileSync(${JSON.stringify(launchesPath)}, ${read} + "\\n");`,
        );

        const session = startDevSession(project.root);
        await expect.poll(() => readIfWritten(launchesPath)).toMatch(/second\n$/);
        await session.stop();
    });

    it("reconnects without an error when the MCP server closes during registration", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { applicationId } from "virtual:gtkx-config";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, applicationId);`,
        );

        const socketPath = join(project.root, "mcp.sock");
        const connections: Socket[] = [];

        const server = createServer((socket) => {
            connections.push(socket);
            const isFirst = connections.length === 1;

            socket.on("data", (data) => {
                if (isFirst && data.toString().includes("app.register")) {
                    socket.destroy();
                }
            });
        });

        server.listen(socketPath);
        await once(server, "listening");

        const session = spawn(
            process.execPath,
            [join(project.root, "node_modules/@gtkx/cli/bin/gtkx.js"), "dev", "--headless", "--size", "640x480"],
            {
                cwd: project.root,
                env: {
                    ...Object.fromEntries(
                        Object.entries(process.env).filter(
                            ([name]) => !name.startsWith("VITEST") && name !== "DISPLAY",
                        ),
                    ),
                    GTKX_MCP_SOCKET_PATH: socketPath,
                },
            },
        );

        let output = "";
        session.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
        session.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
        const stop = stopWhenTestEnds(session);

        try {
            await expect.poll(() => connections.length).toBeGreaterThan(1);
        } finally {
            await stop();

            for (const socket of connections) {
                socket.destroy();
            }

            server.close();
        }

        expect(output).toContain("Disconnected from MCP server");
        expect(output).not.toContain("Failed to register");
    });

    it("keeps the running app registered while configuration is invalid and restarts after repair", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const editedPath = join(project.root, "edited.txt");
        const configPath = join(project.root, "custom.config.ts");
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");
        project.write("custom.config.ts", config);

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { applicationId } from "virtual:gtkx-config";
            import { existsSync, writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: applicationId + ".Runtime" });
            application.setDefault();
            application.register(null);
            application.hold();
            if (!existsSync(${JSON.stringify(editedPath)})) {
                writeFileSync(${JSON.stringify(configPath)}, 'export default { applicationId: "invalid" };');
                writeFileSync(${JSON.stringify(editedPath)}, "edited");
            }
            writeFileSync(${JSON.stringify(readyPath)}, application.applicationId);`,
        );

        const socketPath = join(project.root, "mcp.sock");
        vi.stubEnv("GTKX_MCP_SOCKET_PATH", socketPath);
        const [clientTransport, transport] = InMemoryTransport.createLinkedPair();
        const server = createMcpServer({ transport, socketPath, version: "1.0.0" });
        const client = new Client({ name: "config-edit-test", version: "1.0.0" });

        try {
            await server.start();
            await client.connect(clientTransport);

            await withSession(
                { name: "dev", args: ["--config", "custom.config.ts"] },
                project.root,
                readyPath,
                async () => {
                    expect(readFileSync(readyPath, "utf8")).toBe("org.gtkx.example.Runtime");

                    const apps = await client.callTool({
                        name: "gtkx_list_apps",
                        arguments: { waitForApps: true, timeout: 10_000 },
                    });

                    expect(JSON.stringify(apps)).toContain("org.gtkx.example.Runtime");
                    project.write("custom.config.ts", config.replace("org.gtkx.example", "org.gtkx.repaired"));
                    await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("org.gtkx.repaired.Runtime");

                    await expect
                        .poll(async () => JSON.stringify(await client.callTool({ name: "gtkx_list_apps" })))
                        .toContain("org.gtkx.repaired.Runtime");
                },
            );
        } finally {
            await client.close();
            await server.stop();
        }
    });

    it("keeps the dev session up after the application fails while activating", async () => {
        using project = createProject({ codegen: true });
        const failedPath = join(project.root, "failed.txt");
        const readyPath = join(project.root, "ready.txt");

        const entry = (activate: string) => `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { writeFileSync } from "node:fs";
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example" onActivate={() => { ${activate} }}>
                    <AdwApplicationWindow />
                </AdwApplication>
            );`;

        project.write(
            "src/index.tsx",
            entry(`writeFileSync(${JSON.stringify(failedPath)}, "failed"); throw new Error("Activation failed");`),
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, failedPath, async () => {
                await expect
                    .poll(async () => (await callTool(client, "gtkx_get_widget_tree", { appTimeout: 1000 })).text)
                    .toContain("Activation failed");

                project.write("src/index.tsx", entry(`writeFileSync(${JSON.stringify(readyPath)}, "ready");`));
                await expect.poll(() => existsSync(readyPath)).toBe(true);
            });
        });
    });

    it("waits once for a change after the application fails while starting", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `export const Content = () => {
                throw new Error("Rendering the card failed");
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            const session = spawn(
                process.execPath,
                [join(project.root, "node_modules/@gtkx/cli/bin/gtkx.js"), "dev", "--headless", "--size", "640x480"],
                {
                    cwd: project.root,
                    env: Object.fromEntries(
                        Object.entries(process.env).filter(
                            ([name]) => !name.startsWith("VITEST") && name !== "DISPLAY",
                        ),
                    ),
                },
            );

            let output = "";
            session.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
            session.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
            const stop = stopWhenTestEnds(session);

            try {
                await expect
                    .poll(async () => (await callTool(client, "gtkx_get_widget_tree", { appTimeout: 1000 })).text)
                    .toContain("Rendering the card failed");

                project.write("src/content.tsx", "export const Content = () => null;");
                await expect.poll(() => existsSync(readyPath)).toBe(true);
            } finally {
                await stop();
            }

            expect(output.match(/Waiting for a change/g)).toHaveLength(1);
        });
    });

    it("points application errors in development at the source line that threw", async () => {
        using project = createProject();

        writeWidgetApp(
            project,
            join(project.root, "ready.txt"),
            [
                `import { useEffect, useState } from "react";`,
                `export const Content = () => {`,
                `    const [isBroken, setIsBroken] = useState(false);`,
                `    useEffect(() => setIsBroken(true), []);`,
                `    if (isBroken) throw new Error("Rendering the card failed");`,
                `    return null;`,
                `};`,
            ].join("\n"),
        );

        const session = spawn(
            process.execPath,
            [join(project.root, "node_modules/@gtkx/cli/bin/gtkx.js"), "dev", "--headless", "--size", "640x480"],
            {
                cwd: project.root,
                env: Object.fromEntries(
                    Object.entries(process.env).filter(([name]) => !name.startsWith("VITEST") && name !== "DISPLAY"),
                ),
            },
        );

        let output = "";
        session.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
        session.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
        const stop = stopWhenTestEnds(session);

        try {
            await expect.poll(() => output).toContain("Waiting for a change");
            expect(output).toMatch(/at Content \(.*\/src\/content\.tsx:5:\d+\)/);
        } finally {
            await stop();
        }
    });

    it.each([
        ["a component", "export const Content = () => load();"],
        ["a module", "load(); export const Content = () => null;"],
    ])("prints the cause of an error that %s throws, at the source line that threw it", async (_thrower, content) => {
        using project = createProject();

        writeWidgetApp(
            project,
            join(project.root, "ready.txt"),
            [
                `const read = (): never => {`,
                `    throw new Error("The disk is locked");`,
                `};`,
                `const load = (): never => {`,
                `    try {`,
                `        return read();`,
                `    } catch (error) {`,
                `        throw new Error("Loading the card failed", { cause: error });`,
                `    }`,
                `};`,
                content,
            ].join("\n"),
        );

        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("Waiting for a change");
        await session.stop();
        const output = session.output();
        expect(output.match(/The disk is locked/g)).toHaveLength(1);
        expect(output).toMatch(/at read \(.*\/src\/content\.tsx:2:\d+\)/);
        expect(output).toMatch(/at load \(.*\/src\/content\.tsx:8:\d+\)/);
    });

    it("names source lines in the stacks an application reads, traces and handles in development", async () => {
        using project = createProject();

        writeWidgetApp(
            project,
            join(project.root, "ready.txt"),
            [
                `import { Component, type ReactNode, useEffect } from "react";`,
                `class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {`,
                `    state = { hasFailed: false };`,
                `    static getDerivedStateFromError() {`,
                `        return { hasFailed: true };`,
                `    }`,
                `    render() {`,
                `        return this.state.hasFailed ? null : this.props.children;`,
                `    }`,
                `}`,
                `const Card = () => {`,
                `    throw new Error("Caught while rendering");`,
                `};`,
                `console.log(new Error("Read by the module").stack);`,
                `process.on("exit", () => console.log(new Error("Read at exit").stack));`,
                `export const Content = () => {`,
                `    useEffect(() => {`,
                `        console.log(new Error("Read by an effect").stack);`,
                `        const timer = setTimeout(() => {`,
                `            console.log(new Error("Read by a timer").stack);`,
                `            console.trace("Traced by a timer");`,
                `        });`,
                `        return () => clearTimeout(timer);`,
                `    }, []);`,
                `    return <Boundary><Card /></Boundary>;`,
                `};`,
            ].join("\n"),
        );

        const session = startDevSession(project.root);

        const lineBelow = (message: string) =>
            new RegExp(String.raw`${message}\n.*/src/content\.tsx:(\d+):\d+`).exec(session.output())?.[1];

        await expect.poll(() => lineBelow("Traced by a timer")).toBe("21");
        await session.stop();
        await expect.poll(() => lineBelow("Read at exit")).toBe("15");
        expect(lineBelow("Read by the module")).toBe("14");
        expect(lineBelow("Caught while rendering")).toBe("12");
        expect(lineBelow("Read by an effect")).toBe("18");
        expect(lineBelow("Read by a timer")).toBe("20");
    });

    it("keeps the stack trace limit of an application whose messages and components it compiles", async () => {
        using project = createProject();
        const limitPath = join(project.root, "limit.txt");

        writeWidgetApp(
            project,
            join(project.root, "ready.txt"),
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            import { t } from "@gtkx/i18n";
            import { writeFileSync } from "node:fs";
            import { useEffect, useState } from "react";
            export const Content = () => {
                const [name] = useState("Ada");
                useEffect(() => writeFileSync(${JSON.stringify(limitPath)}, String(Error.stackTraceLimit)), []);
                return <GtkLabel label={t("Hello, {{name}}!", { name })} />;
            };`,
        );

        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));
        await withSession("dev", project.root, limitPath, async () => {});
        expect(readFileSync(limitPath, "utf8")).toBe("10");
    });

    it("reports each function the React Compiler skips by name, where it stopped, after each save and in a build", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        const content = (label: string) =>
            [
                `import { GtkLabel } from "@gtkx/jsx/gtk";`,
                `export const Content = () => {`,
                `    const label = ${JSON.stringify(label)};`,
                `    return <GtkLabel label={label + String(0n)} />;`,
                `};`,
                `export const Caption = ({ text }: { text: string }) => <GtkLabel label={text} />;`,
            ].join("\n");

        writeWidgetApp(project, readyPath, content("rendered"));

        project.write(
            "src/index.tsx",
            [
                `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";`,
                `import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";`,
                `import { createRoot } from "@gtkx/react";`,
                `import { writeFileSync } from "node:fs";`,
                `import { useEffect } from "react";`,
                `import { Content } from "./content.tsx";`,
                `const Ready = () => {`,
                `    useEffect(() => writeFileSync(${JSON.stringify(readyPath)}, "ready"), []);`,
                `    return <GtkLabel label={String(1n)} />;`,
                `};`,
                `createRoot().render(`,
                `    <AdwApplication applicationId="org.gtkx.example">`,
                `        <AdwApplicationWindow><GtkBox><Ready /><Content /></GtkBox></AdwApplicationWindow>`,
                `    </AdwApplication>,`,
                `);`,
            ].join("\n"),
        );

        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));

        const reports = (output: string, location: string) =>
            output.split("\n").filter((line) => line.includes(location));

        const contentReport: unknown = expect.stringMatching(/\bContent\b.*:4:44\b/);
        const readyReport: unknown = expect.stringMatching(/\bReady\b.*:9:36\b/);
        const session = startDevSession(project.root);

        try {
            await expect.poll(() => existsSync(readyPath)).toBe(true);
            await expect.poll(() => reports(session.output(), "src/content.tsx:")).toEqual([contentReport]);
            await expect.poll(() => reports(session.output(), "src/index.tsx:")).toEqual([readyReport]);
            project.write("src/content.tsx", content("drawn"));

            await expect
                .poll(() => reports(session.output(), "src/content.tsx:"))
                .toEqual([contentReport, contentReport]);

            expect(reports(session.output(), "src/index.tsx:")).toEqual([readyReport]);
        } finally {
            await session.stop();
        }

        const buildOutput = await invoke(["build", "--cwd", project.root]);
        expect(reports(buildOutput, "src/content.tsx:")).toEqual([contentReport]);
        expect(reports(buildOutput, "src/index.tsx:")).toEqual([readyReport]);
    });

    it("tells MCP clients which error stopped the application", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const failPath = join(project.root, ".gtkx", "fail");

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { existsSync, writeFileSync } from "node:fs";
            import { useEffect, useState } from "react";
            const Content = () => {
                const [hasFailed, setHasFailed] = useState(false);
                useEffect(() => {
                    writeFileSync(${JSON.stringify(readyPath)}, "ready");
                    const timer = setInterval(() => setHasFailed(existsSync(${JSON.stringify(failPath)})), 50);
                    return () => clearInterval(timer);
                }, []);
                if (hasFailed) throw new Error("Rendering the preview failed");
                return null;
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow><Content /></AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const apps = await client.callTool({
                    name: "gtkx_list_apps",
                    arguments: { waitForApps: true, timeout: 30_000 },
                });

                expect(JSON.stringify(apps)).toContain("org.gtkx.example");
                project.write(".gtkx/fail", "fail");

                await expect
                    .poll(async () => JSON.stringify(await client.callTool({ name: "gtkx_get_widget_tree" })))
                    .toContain("Rendering the preview failed");

                const listed = await callTool(client, "gtkx_list_apps");
                const [app] = JSON.parse(listed.text) as { applicationId: string; windows?: unknown; error?: string }[];
                expect(app).toMatchObject({ applicationId: "org.gtkx.example" });
                expect(app?.windows).toBeUndefined();
                expect(app?.error).toContain("Rendering the preview failed");
            });
        });
    });

    it("ends the application like Node when a native callback throws, unless the app handles it", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        const failPath = join(project.root, ".gtkx", "fail");
        const handledPath = join(project.root, "handled.txt");

        const content = (setup: string) =>
            `import * as GLib from "@gtkx/gi/glib";
            import { existsSync, rmSync, writeFileSync } from "node:fs";
            import { useEffect } from "react";
            ${setup}
            export const Content = () => {
                useEffect(() => {
                    let source: number | null = GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, 50, () => {
                        if (existsSync(${JSON.stringify(failPath)})) {
                            rmSync(${JSON.stringify(failPath)});
                            source = null;
                            throw new Error("Saving the draft failed");
                        }
                        return GLib.SOURCE_CONTINUE;
                    });
                    return () => {
                        if (source !== null) {
                            GLib.sourceRemove(source);
                        }
                    };
                }, []);
                return null;
            };`;

        const listedApp = async (client: Client) =>
            (
                JSON.parse((await callTool(client, "gtkx_list_apps")).text) as {
                    windows?: unknown;
                    error?: string;
                }[]
            )[0];

        writeWidgetApp(project, readyPath, content(""));

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                project.write(".gtkx/fail", "fail");
                await expect.poll(async () => (await listedApp(client))?.error).toContain("Saving the draft failed");
                rmSync(readyPath);

                project.write(
                    "src/content.tsx",
                    content(
                        `process.on("uncaughtException", (error) => writeFileSync(${JSON.stringify(handledPath)}, String(error)));`,
                    ),
                );

                await expect.poll(() => existsSync(readyPath)).toBe(true);
                project.write(".gtkx/fail", "fail");
                await expect.poll(() => existsSync(handledPath)).toBe(true);
                await expect.poll(async () => (await listedApp(client))?.windows).toBeDefined();
            });
        });
    });

    it("prints each file watch error once", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(readyPath)}, "ready");`,
        );

        symlinkSync("loop", join(project.root, "src/loop"));
        const session = startDevSession(project.root);
        await expect.poll(() => existsSync(readyPath)).toBe(true);
        await expect.poll(() => session.output()).toContain("ELOOP");
        await session.stop();
        expect(session.output().match(/ELOOP/g)).toHaveLength(1);
    });

    it("watches linked packages, files, catalogs and sources, but no other directory outside the project", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        using outside = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-outside-"));
        const readyPath = join(project.root, "ready.json");

        const write = (path: string, content: string) => {
            mkdirSync(join(outside.path, path, ".."), { recursive: true });
            writeFileSync(join(outside.path, path), content);
        };

        const link = (target: string, path: string) => {
            mkdirSync(join(project.root, path, ".."), { recursive: true });
            symlinkSync(join(outside.path, target), join(project.root, path));
        };

        const ready = () => JSON.parse(readFileSync(readyPath, "utf8")) as { pid: string; names: string[] };
        write("run/mounted.txt", "mounted");
        write("shared/package.json", JSON.stringify({ name: "shared", type: "module", exports: "./index.ts" }));
        write("shared/index.ts", 'export const shared = "shared";');
        write("brand/index.ts", 'export const brand = "brand";');
        write("brand/unused.ts", "");
        write("notes.txt", "notes");
        write("po/LINGUAS", "");
        link("run", "build-dir/var/run");
        link("shared", "node_modules/shared");
        link("brand", "src/brand");
        link("notes.txt", "build-dir/var/notes.txt");
        link("po", "po");

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            import { shared } from "shared";
            import { brand } from "./brand/index.ts";
            writeFileSync(
                ${JSON.stringify(readyPath)},
                JSON.stringify({ pid: String(process.pid), names: [shared, brand] }),
            );`,
        );

        await withSession("dev", project.root, readyPath, async () => {
            const followed = ["notes.txt", "po/LINGUAS", "shared/index.ts", "brand/index.ts", "brand/unused.ts"];
            const linked = [...followed, "run", "run/mounted.txt"];

            const watched = () => {
                const inodes = watchedInodes(ready().pid);

                return linked.filter((path) => inodes.has(statSync(join(outside.path, path)).ino.toString(16)));
            };

            await expect.poll(watched).toEqual(followed);
            write("shared/index.ts", 'export const shared = "edited package";');
            await expect.poll(() => ready().names).toEqual(["edited package", "brand"]);
            write("brand/index.ts", 'export const brand = "edited directory";');
            await expect.poll(() => ready().names).toEqual(["edited package", "edited directory"]);
        });
    });

    it("restarts a stopped application once the module it misses exists in a linked source directory", async () => {
        using project = createProject();
        using outside = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-outside-"));
        const readyPath = join(project.root, "ready.txt");

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            import { color } from "./brand/color.ts";
            writeFileSync(${JSON.stringify(readyPath)}, color);`,
        );

        symlinkSync(outside.path, join(project.root, "src/brand"));
        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("Waiting for a change");
        writeFileSync(join(outside.path, "color.ts"), 'export const color = "blue";');
        await expect.poll(() => existsSync(readyPath) && readFileSync(readyPath, "utf8")).toBe("blue");
        await session.stop();
    });

    it("restarts without an evaluation error when a module that registers a GObject type changes", async () => {
        using project = createProject();
        const pidPath = join(project.root, "pid.txt");

        const plot = (bound: number) => `import * as Gtk from "@gtkx/gi/gtk";
            import { registerClass } from "@gtkx/runtime";
            class PlotBase extends Gtk.DrawingArea {
                bound = ${String(bound)};
            }
            export const Plot = registerClass(PlotBase, { typeName: "ExamplePlot" });`;

        project.write("src/plot.ts", plot(1));

        writeWidgetApp(
            project,
            join(project.root, "ready.txt"),
            `import { writeFileSync } from "node:fs";
            import { useEffect } from "react";
            import "./plot.ts";
            export const Content = () => {
                useEffect(() => writeFileSync(${JSON.stringify(pidPath)}, String(process.pid)), []);
                return null;
            };`,
        );

        const session = startDevSession(project.root);
        await expect.poll(() => readFileSync(pidPath, "utf8")).not.toBe("");
        const initial = readFileSync(pidPath, "utf8");
        project.write("src/plot.ts", plot(2));
        await expect.poll(() => readFileSync(pidPath, "utf8")).not.toBe(initial);
        await session.stop();
        expect(session.output()).not.toContain("Error when evaluating");
    });
});
