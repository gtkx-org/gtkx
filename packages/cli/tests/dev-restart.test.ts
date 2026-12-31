import { downloadGlitter } from "@gtkx/utils";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { invoke, startDevSession, withSession, writeWidgetApp } from "./invoke.js";
import { createProject, linkWorkspaceBindings } from "./project.js";

const loadedLibraryPath = (name: string): string => {
    const [path] = readFileSync("/proc/self/maps", "utf8").match(new RegExp(`/\\S*/${RegExp.escape(name)}\\S*`)) ?? [];

    if (path === undefined) {
        throw new Error(`The test process does not load ${name}`);
    }

    return path;
};

const gir = (functions: string[], namespace = "Probe") => `<?xml version="1.0"?>
    <repository version="1.0" xmlns="http://www.gtk.org/introspection/core/1.0"
      xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
      <include name="GLib" version="2.0"/>
      <namespace name="${namespace}" version="1.0" shared-library="libglib-2.0.so.0" c:prefix="G">
        ${functions
            .map(
                (name) => `<function name="${name}" c:identifier="g_get_${name}">
                  <return-value transfer-ownership="none"><type name="utf8"/></return-value>
                </function>`,
            )
            .join("\n")}
      </namespace>
    </repository>`;

const isRunning = (pid: number) => {
    try {
        process.kill(pid, 0);

        return true;
    } catch {
        return false;
    }
};

describe("gtkx dev restarts", () => {
    it("reloads imported configuration after atomic saves and missing directories are created", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"] });
        const readyPath = join(project.root, "ready.txt");
        const attemptedPath = join(project.root, "attempted.txt");
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");

        project.write(
            "gtkx.config.ts",
            `import { applicationId } from "./settings.ts";\n${config.replace('"org.gtkx.example"', "applicationId")}`,
        );

        const settings = (applicationId: string) => `export const applicationId = ${JSON.stringify(applicationId)};`;
        project.write("settings.ts", settings("org.gtkx.initial"));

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

        await withSession("dev", project.root, readyPath, async () => {
            expect(readFileSync(readyPath, "utf8")).toBe("org.gtkx.initial");
            project.write("settings.tmp", settings("org.gtkx.atomic"));
            renameSync(join(project.root, "settings.tmp"), join(project.root, "settings.ts"));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("org.gtkx.atomic");

            project.write(
                "gtkx.config.ts",
                `import { writeFileSync } from "node:fs";
                export default async () => {
                    writeFileSync(${JSON.stringify(attemptedPath)}, "attempted");
                    const { applicationId } = await import("./generated/nested/settings.js");
                    ${config.replace("export default", "return").replace('"org.gtkx.example"', "applicationId")}
                };`,
            );

            await expect.poll(() => existsSync(attemptedPath)).toBe(true);
            expect(readFileSync(readyPath, "utf8")).toBe("org.gtkx.atomic");
            project.write("generated/nested/settings.ts", settings("org.gtkx.recovered"));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("org.gtkx.recovered");
            project.write("generated/nested/settings.ts", settings("org.gtkx.updated"));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("org.gtkx.updated");
            rmSync(join(project.root, "generated/nested"), { recursive: true });
            await setTimeout(20);
            project.write("generated/nested/settings.ts", settings("org.gtkx.recreated"));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("org.gtkx.recreated");
            project.write("generated/nested/settings.ts", settings("org.gtkx.latest"));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("org.gtkx.latest");
        });
    });

    it("regenerates bindings and restarts when GIR files of declared libraries change", async () => {
        using project = createProject({ codegen: true, libraries: ["Probe-1.0"], girPath: ["gir"] });
        const readyPath = join(project.root, "ready.txt");
        const launchesPath = join(project.root, "launches.txt");
        project.write("gir/Probe-1.0.gir", gir(["user_name"]));

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import * as Probe from "@gtkx/gi/probe";
            import { appendFileSync, writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: "org.gtkx.example" });
            application.setDefault();
            application.register(null);
            application.hold();
            appendFileSync(${JSON.stringify(launchesPath)}, "x");
            writeFileSync(${JSON.stringify(readyPath)}, typeof Probe.hostName);`,
        );

        const output = await withSession("dev", project.root, readyPath, async () => {
            expect(readFileSync(readyPath, "utf8")).toBe("undefined");
            project.write("gir/Probe-1.0.gir", gir(["user_name", "host_name"]));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("function");
            expect(readFileSync(launchesPath, "utf8")).toBe("xx");
            project.write("gir/Extra-1.0.gir", gir(["user_name"], "Extra"));

            project.write(
                "gtkx.config.ts",
                readFileSync(join(project.root, "gtkx.config.ts"), "utf8").replace(
                    '"Probe-1.0"',
                    '"Probe-1.0","Extra-1.0"',
                ),
            );

            await expect.poll(() => readFileSync(launchesPath, "utf8")).toBe("xxx");
            project.write("gir/Extra-1.0.gir", gir(["user_name", "host_name"], "Extra"));
            await expect.poll(() => readFileSync(launchesPath, "utf8")).toBe("xxxx");
        });

        expect(output).toContain("regenerating bindings");
        project.write("gir/Probe-1.0.gir", gir(["user_name", "host_name", "real_name"]));
        expect(await invoke(["build", "--cwd", project.root])).toContain("generated bindings out of date");
    }, 600_000);

    it("restarts once when the configuration adds a GIR directory", async () => {
        using project = createProject({ codegen: true, libraries: ["Probe-1.0"], girPath: ["gir"] });
        const readyPath = join(project.root, "ready.txt");
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");
        project.write("gir/Probe-1.0.gir", gir(["user_name"]));
        project.write("added/Probe-1.0.gir", gir(["user_name", "host_name"]));

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import * as Probe from "@gtkx/gi/probe";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: "org.gtkx.example" });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, Object.keys(Probe).join(" "));`,
        );

        const output = await withSession("dev", project.root, readyPath, async () => {
            expect(readFileSync(readyPath, "utf8")).toBe("userName");
            project.write("gtkx.config.ts", config.replace('["gir"]', '["added","gir"]'));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("hostName userName");
            project.write("added/Probe-1.0.gir", gir(["host_name"]));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("hostName");
        });

        expect(output.match(/Restarting dev runner/g)).toHaveLength(2);
    }, 600_000);

    it("restarts once when the configuration adds an import", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.txt");
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");
        const settings = (applicationId: string) => `export const applicationId = ${JSON.stringify(applicationId)};`;
        project.write("settings/id.ts", settings("org.gtkx.imported"));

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

        const output = await withSession("dev", project.root, readyPath, async () => {
            expect(readFileSync(readyPath, "utf8")).toBe("org.gtkx.example");

            project.write(
                "gtkx.config.ts",
                `import { applicationId } from "./settings/id.ts";\n${config.replace('"org.gtkx.example"', "applicationId")}`,
            );

            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("org.gtkx.imported");
            project.write("settings/id.ts", settings("org.gtkx.edited"));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("org.gtkx.edited");
        });

        expect(output.match(/Restarting dev runner/g)).toHaveLength(2);
    });

    it("waits for a change when a listed library fails to load", async () => {
        using project = createProject({ codegen: true, libraries: ["Probe-1.0"], girPath: ["gir"] });
        const readyPath = join(project.root, "ready.txt");
        const libraryPath = join(project.root, "lib/libprobe.so");

        project.write(
            "gir/Probe-1.0.gir",
            `<?xml version="1.0"?>
            <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
              xmlns:c="http://www.gtk.org/introspection/c/1.0">
              <include name="GObject" version="2.0"/>
              <namespace name="Probe" version="1.0" shared-library="${libraryPath}" c:prefix="Probe">
                <function name="process_id" c:identifier="getpid">
                  <return-value transfer-ownership="none"><type name="gint" c:type="int"/></return-value>
                </function>
              </namespace>
            </repository>`,
        );

        project.write(
            "src/index.ts",
            `import * as Probe from "@gtkx/gi/probe";
            import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(readyPath)}, String(Probe.processId() === process.pid));`,
        );

        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("Waiting for a change");
        mkdirSync(dirname(libraryPath));
        symlinkSync(loadedLibraryPath("libc.so"), libraryPath);
        await expect.poll(() => existsSync(readyPath) && readFileSync(readyPath, "utf8")).toBe("true");
    }, 600_000);

    it("loads Glitter into the app and its forked children only while future.v3UseGlitter is on", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.json");
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");
        const glitter = realpathSync(await downloadGlitter(process.arch));
        const glitterLibraries = [join(glitter, "lib/libadwaita-1.so.0"), join(glitter, "lib/libgtk-4.so.1")];

        project.write(
            "src/libraries.ts",
            `import * as Adw from "@gtkx/gi/adw";
            import { readFileSync } from "node:fs";
            Adw.getMajorVersion();
            const maps = readFileSync("/proc/self/maps", "utf8");
            export const libraries = [...new Set(maps.match(/\\/\\S*lib(?:gtk-4|adwaita-1)\\.so\\S*/g))].sort();`,
        );

        project.write("src/child.ts", 'import { libraries } from "./libraries.js";\nprocess.send?.(libraries);');

        project.write(
            "src/index.ts",
            `import { fork } from "node:child_process";
            import { once } from "node:events";
            import { writeFileSync } from "node:fs";
            import { libraries } from "./libraries.ts";
            const [child] = await once(fork(new URL("./child.js", import.meta.url)), "message");
            writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({ app: libraries, child }));`,
        );

        const report = () => JSON.parse(readFileSync(readyPath, "utf8")) as { app: string[]; child: string[] };

        await withSession("dev", project.root, readyPath, async () => {
            const system = report();
            expect(system.app).toHaveLength(2);
            expect(system.child).toEqual(system.app);
            expect(system.app).not.toEqual(glitterLibraries);

            project.write(
                "gtkx.config.ts",
                `${config.replace("export default ", "const settings = ")}\nexport default { ...settings, future: { v3UseGlitter: true } };`,
            );

            await expect.poll(report).toEqual({ app: glitterLibraries, child: glitterLibraries });
            project.write("gtkx.config.ts", config);
            await expect.poll(report).toEqual(system);
        });
    });

    it("restarts with the reinstalled dependency when the lockfile changes", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");

        const install = (version: string) => {
            project.write(
                "node_modules/clock-format/package.json",
                JSON.stringify({ name: "clock-format", version, type: "module", exports: "./index.js" }),
            );

            project.write("node_modules/clock-format/index.js", `export const version = ${JSON.stringify(version)};`);

            project.write(
                "package-lock.json",
                JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/clock-format": { version } } }),
            );
        };

        install("1.0.0");

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { version } from "clock-format";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: "org.gtkx.example" });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, version);`,
        );

        await withSession("dev", project.root, readyPath, async () => {
            expect(readFileSync(readyPath, "utf8")).toBe("1.0.0");
            install("2.0.0");
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("2.0.0");
        });
    });

    it("keeps running through an install that leaves the GTKX packages unresolvable for a while", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const launchesPath = join(project.root, "launches.txt");
        const runtime = join(project.root, "node_modules/@gtkx/runtime");

        const lock = (step: number) =>
            project.write("package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: {}, step }));

        lock(0);

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { appendFileSync, writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: "org.gtkx.example" });
            application.setDefault();
            application.register(null);
            application.hold();
            appendFileSync(${JSON.stringify(launchesPath)}, "x");
            writeFileSync(${JSON.stringify(readyPath)}, "ready");`,
        );

        await withSession("dev", project.root, readyPath, async () => {
            renameSync(runtime, `${runtime}.moving`);
            lock(1);
            await setTimeout(1000);
            renameSync(`${runtime}.moving`, runtime);
            lock(2);
            await expect.poll(() => readFileSync(launchesPath, "utf8")).toBe("xx");
        });
    });

    it("stops when an install switches the project to another @gtkx/cli", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const cli = join(project.root, "node_modules/@gtkx/cli");

        const lock = (step: number) =>
            project.write("package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: {}, step }));

        lock(0);

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: "org.gtkx.example" });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));`,
        );

        const output = await withSession("dev", project.root, readyPath, async () => {
            const pid = Number(readFileSync(readyPath, "utf8"));
            unlinkSync(cli);

            project.write(
                "node_modules/@gtkx/cli/package.json",
                JSON.stringify({ name: "@gtkx/cli", version: "9.9.9" }),
            );

            lock(1);
            await expect.poll(() => isRunning(pid)).toBe(false);
        });

        expect(output).toContain("was replaced by 9.9.9 while it was running");
    });

    it.each([
        { manager: "npm", lockfile: "package-lock.json", record: "node_modules/.package-lock.json" },
        { manager: "Yarn", lockfile: "yarn.lock", record: "node_modules/.yarn-state.yml" },
    ])(
        "stops without another launch when $manager writes the lockfile before it replaces @gtkx/cli",
        async ({ lockfile, record }) => {
            using project = createProject({ codegen: true });
            const readyPath = join(project.root, "ready.txt");
            const launchesPath = join(project.root, "launches.txt");
            const cli = join(project.root, "node_modules/@gtkx/cli");
            const processes: number[] = [];
            project.write(lockfile, "{}");
            project.write(record, "{}");

            project.write(
                "src/index.ts",
                `import { Application } from "@gtkx/gi/gio";
                import { appendFileSync, writeFileSync } from "node:fs";
                export const application = new Application({ applicationId: "org.gtkx.example" });
                application.setDefault();
                application.register(null);
                application.hold();
                appendFileSync(${JSON.stringify(launchesPath)}, "x");
                writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));`,
            );

            await withSession("dev", project.root, readyPath, async () => {
                processes.push(Number(readFileSync(readyPath, "utf8")));
                project.write(lockfile, '{ "step": 1 }');
                await setTimeout(1000);
                unlinkSync(cli);

                project.write(
                    "node_modules/@gtkx/cli/package.json",
                    JSON.stringify({ name: "@gtkx/cli", version: "9.9.9" }),
                );

                project.write(record, '{ "step": 1 }');
                await expect.poll(() => processes.some(isRunning)).toBe(false);
            });

            expect(readFileSync(launchesPath, "utf8")).toBe("x");
        },
    );

    it("restarts once after an install that replaces the GIR files of a package", async () => {
        using project = createProject({ codegen: true, libraries: ["Probe-1.0"], girPath: ["node_modules/probe"] });
        const readyPath = join(project.root, "ready.txt");
        project.write("package-lock.json", "{}");
        project.write("node_modules/.package-lock.json", "{}");
        project.write("node_modules/probe/Probe-1.0.gir", gir(["user_name"]));

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import * as Probe from "@gtkx/gi/probe";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: "org.gtkx.example" });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, Object.keys(Probe).join(" "));`,
        );

        const output = await withSession("dev", project.root, readyPath, async () => {
            project.write("node_modules/probe/Probe-1.0.gir", gir([]));
            await setTimeout(1000);
            project.write("node_modules/probe/Probe-1.0.gir", gir(["user_name", "host_name"]));
            project.write("node_modules/.package-lock.json", '{ "step": 1 }');
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("hostName userName");
        });

        expect(output.match(/Restarting dev runner/g)).toHaveLength(1);
    });

    it("loads the bindings once when an install removes their links while the application loads", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const launchesPath = join(project.root, "launches.txt");

        project.write(
            "gtkx.config.ts",
            `import { appendFileSync, rmSync } from "node:fs";
            const removeLinks = {
                name: "remove-links",
                transform(code, id) {
                    if (id.endsWith("/src/index.ts")) {
                        appendFileSync(${JSON.stringify(launchesPath)}, "x");
                        rmSync(${JSON.stringify(join(project.root, "node_modules/@gtkx/gi"))});
                    }
                },
            };
            export default {
                applicationId: "org.gtkx.example",
                agents: { reference: false, rules: false },
                vite: { plugins: [removeLinks] },
            };`,
        );

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { Button } from "@gtkx/gi/gtk";
            import { writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: "org.gtkx.example" });
            application.setDefault();
            application.register(null);
            application.hold();
            writeFileSync(${JSON.stringify(readyPath)}, Button.name);`,
        );

        await withSession("dev", project.root, readyPath, async () => {
            expect(readFileSync(launchesPath, "utf8")).toBe("x");
        });
    });

    it("restarts from the new copy when an install moves the project's @gtkx/cli without changing its version", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const launchesPath = join(project.root, "launches.txt");
        const cli = join(project.root, "node_modules/@gtkx/cli");
        const copy = join(project.root, "node_modules/.pnpm/cli-copy");

        const lock = (step: number) =>
            project.write("package-lock.json", JSON.stringify({ lockfileVersion: 3, packages: {}, step }));

        lock(0);

        project.write(
            "src/index.ts",
            `import { Application } from "@gtkx/gi/gio";
            import { appendFileSync, writeFileSync } from "node:fs";
            export const application = new Application({ applicationId: "org.gtkx.example" });
            application.setDefault();
            application.register(null);
            application.hold();
            appendFileSync(${JSON.stringify(launchesPath)}, process.argv[1] + "\\n");
            writeFileSync(${JSON.stringify(readyPath)}, "ready");`,
        );

        const output = await withSession("dev", project.root, readyPath, async () => {
            const original = realpathSync(cli);
            mkdirSync(copy, { recursive: true });

            for (const entry of readdirSync(original)) {
                symlinkSync(join(original, entry), join(copy, entry));
            }

            unlinkSync(cli);
            symlinkSync(copy, cli, "dir");
            lock(1);

            await expect
                .poll(() => readFileSync(launchesPath, "utf8").trim().split("\n"))
                .toEqual([expect.not.stringContaining(copy), expect.stringContaining(copy)]);
        });

        expect(output).not.toContain("while it was running");
    });

    it("starts an application that relaunches again once its cleanup has ended, and keeps refreshing it", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        const eventsPath = join(project.root, "events.txt");
        const readEvents = () => readFileSync(eventsPath, "utf8").trimEnd().split("\n");

        const content = (label: string) => `import { relaunch } from "@gtkx/react";
            import { appendFileSync } from "node:fs";
            import { useEffect } from "react";
            const log = (event: string) => appendFileSync(${JSON.stringify(eventsPath)}, event + "\\n");
            const label = ${JSON.stringify(label)};
            export const Content = () => {
                useEffect(() => {
                    log(label + " " + process.env.EXAMPLE_PROFILE);
                    if (process.env.EXAMPLE_PROFILE === "home") {
                        process.env.EXAMPLE_PROFILE = "work";
                        relaunch();
                    }
                    return () => {
                        setTimeout(() => log("cleanup ended"), 100);
                    };
                }, [label]);
                return null;
            };`;

        writeWidgetApp(project, readyPath, content("first"));
        vi.stubEnv("EXAMPLE_PROFILE", "home");

        await withSession("dev", project.root, readyPath, async () => {
            const relaunched = ["first home", "cleanup ended", "first work"];
            await expect.poll(readEvents).toEqual(relaunched);
            project.write("src/content.tsx", content("second"));
            await expect.poll(readEvents).toEqual([...relaunched, "second work", "cleanup ended"]);
        });
    });

    it("keeps an application that relaunches before it renders a service", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.tsx",
            `import { AdwApplication } from "@gtkx/jsx/adw";
            import { createRoot, relaunch } from "@gtkx/react";
            import { writeFileSync } from "node:fs";
            import { useEffect } from "react";
            const Ready = () => {
                useEffect(() => writeFileSync(${JSON.stringify(readyPath)}, process.argv.slice(2).join(" ")), []);
                return null;
            };
            if (process.env.EXAMPLE_PROFILE === "home") {
                process.env.EXAMPLE_PROFILE = "work";
                relaunch();
            } else {
                createRoot().render(
                    <AdwApplication applicationId="org.gtkx.example" startupChildren={<Ready />} />
                );
            }`,
        );

        vi.stubEnv("EXAMPLE_PROFILE", "home");

        await withSession({ name: "dev", applicationArgs: ["--gapplication-service"] }, project.root, readyPath, () =>
            Promise.resolve(),
        );

        expect(readFileSync(readyPath, "utf8")).toBe("--gapplication-service");
    });
});
