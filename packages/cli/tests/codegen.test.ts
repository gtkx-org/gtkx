import { execFile } from "node:child_process";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempDisposableSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { format } from "oxfmt";
import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";
import { invoke } from "./invoke.js";
import { createPnpmWorkspace, createProject, linkWorkspaceBindings } from "./project.js";

describe("gtkx codegen", () => {
    it("generates upstream bindings and documentation through their command arguments", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"] });
        expect(await invoke(["codegen", "--cwd", project.root])).toContain("generated bindings missing");
        expect(existsSync(join(project.root, "node_modules/@gtkx/gi/gio/index.d.ts"))).toBe(true);
        expect(await invoke(["codegen", "--cwd", project.root])).toContain("codegen: bindings up to date");
        await invoke(["docs", "--cwd", project.root, "--out", "reference"]);
        const files = readdirSync(join(project.root, "reference"), { recursive: true });
        expect(files.some((file) => file.toString().endsWith(".md"))).toBe(true);
        await expect(invoke(["docs", "--cwd", project.root, "--out", "../outside"])).rejects.toThrow();
    });

    it(
        "generates a workspace's bindings once and again when a configuration changes",
        { timeout: 900_000 },
        async () => {
            const girPath = ["../../gir"];

            using workspace = createPnpmWorkspace({
                viewer: { applicationId: "org.gtkx.viewer", girPath, libraries: ["Viewer-1.0"] },
                editor: { applicationId: "org.gtkx.editor", girPath, libraries: ["Editor-1.0"] },
            });

            for (const library of ["Viewer-1.0", "Editor-1.0", "Editor-2.0", "Reader-1.0", "Printer-1.0"]) {
                const [name = "", version = ""] = library.split("-");

                workspace.write(
                    `gir/${library}.gir`,
                    `<?xml version="1.0"?>
                <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
                  xmlns:c="http://www.gtk.org/introspection/c/1.0">
                  <include name="GLib" version="2.0"/>
                  <namespace name="${name}" version="${version}" shared-library="libglib-2.0.so.0"
                    c:identifier-prefixes="${name}" c:symbol-prefixes="${name.toLowerCase()}">
                    <constant name="MAJOR" value="1" c:type="MAJOR"><type name="gint" c:type="gint"/></constant>
                  </namespace>
                </repository>`,
                );
            }

            const configureReader = (libraries?: string[]) =>
                workspace.write(
                    "packages/reader/gtkx.config.ts",
                    `export default ${JSON.stringify({ girPath, libraries })};`,
                );

            for (const name of ["reader", "archive"]) {
                workspace.write(
                    `packages/${name}/package.json`,
                    JSON.stringify({ name, version: "1.0.0", type: "module" }),
                );

                workspace.linkApp(`packages/${name}`);
            }

            configureReader();

            workspace.write(
                "packages/archive/gtkx.config.ts",
                `export default ${JSON.stringify({ girPath, libraries: ["Editor-2.0"] })};`,
            );

            const codegen = (project: string) => invoke(["codegen", "--cwd", join(workspace.root, project)]);

            const boundLibraries = () =>
                ["viewer", "editor", "reader", "printer"].filter((name) =>
                    existsSync(join(workspace.root, "node_modules/.gtkx/gi", name, "index.js")),
                );

            expect(await codegen("apps/viewer")).toContain("codegen: bindings generated");
            expect(boundLibraries()).toEqual(["viewer", "editor"]);

            for (const project of ["apps/editor", "packages/reader"]) {
                expect(await codegen(project)).toContain("codegen: bindings up to date");
            }

            const importsViewer = () =>
                existsSync(join(workspace.root, "packages/reader/node_modules/@gtkx/gi/viewer/index.js"));

            expect(importsViewer()).toBe(false);
            configureReader(["Viewer-1.0"]);
            expect(await codegen("apps/viewer")).toContain("codegen: bindings up to date");
            expect(importsViewer()).toBe(true);
            configureReader(["Reader-1.0"]);
            expect(await codegen("apps/viewer")).toContain("codegen: bindings generated");
            expect(boundLibraries()).toEqual(["viewer", "editor", "reader"]);
            configureReader(["Printer-1.0"]);
            expect(await codegen("apps/editor")).toContain("codegen: bindings generated");
            expect(boundLibraries()).toEqual(["viewer", "editor", "printer"]);
        },
    );

    it("keeps the bindings and reference of a workspace that moves", { timeout: 900_000 }, async () => {
        using workspace = createPnpmWorkspace({
            viewer: { applicationId: "org.gtkx.viewer", libraries: ["Gio-2.0"], agents: { rules: false } },
        });

        using moved = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-moved-"));
        await invoke(["codegen", "--cwd", join(workspace.root, "apps/viewer")]);
        const page = "apps/viewer/.gtkx/reference/index.md";
        workspace.write(page, "kept");
        cpSync(workspace.root, moved.path, { recursive: true, verbatimSymlinks: true });
        const output = await invoke(["codegen", "--cwd", join(moved.path, "apps/viewer")]);
        expect(output).toContain("codegen: bindings up to date");
        expect(readFileSync(join(moved.path, page), "utf8")).toBe("kept");
    });

    it.each([
        { name: "without a configuration file", config: null },
        { name: "whose configuration sets no application ID", config: { codegen: false } },
    ])("tests a component library $name", async ({ config }) => {
        using project = createProject({ codegen: config === null });

        if (config === null) {
            rmSync(join(project.root, "gtkx.config.ts"));
        } else {
            project.write("gtkx.config.ts", `export default ${JSON.stringify(config)};`);
            linkWorkspaceBindings(project.root);
        }

        project.write(
            "src/badge.tsx",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            export const Badge = ({ label }: { label: string }) => <GtkLabel label={label} cssClasses={["badge"]} />;`,
        );

        project.write(
            "tests/badge.test.tsx",
            `import { render, screen } from "@gtkx/testing";
            import { expect, test } from "vitest";
            import { Badge } from "../src/badge.tsx";
            test("renders the badge", async () => {
                await render(<Badge label="New" />);
                expect(await screen.findByText("New")).toBeTruthy();
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.tsx"] } };`,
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

        for (const path of ["AGENTS.md", "CLAUDE.md", ".gtkx/reference"]) {
            expect(existsSync(join(project.root, path))).toBe(false);
        }
    });

    it.each([
        { name: "without a configuration file", config: null },
        { name: "whose configuration sets no application ID", config: { libraries: ["Gio-2.0"] } },
    ])("generates bindings and documentation for a component library $name", async ({ config }) => {
        using project = createProject({ codegen: true });

        if (config === null) {
            rmSync(join(project.root, "gtkx.config.ts"));
        } else {
            project.write("gtkx.config.ts", `export default ${JSON.stringify(config)};`);
        }

        expect(await invoke(["codegen", "--cwd", project.root])).toContain("codegen: bindings generated");
        expect(existsSync(join(project.root, "node_modules/@gtkx/gi/gtk/index.d.ts"))).toBe(true);

        for (const path of ["AGENTS.md", "CLAUDE.md", ".gtkx/reference"]) {
            expect(existsSync(join(project.root, path))).toBe(false);
        }

        await invoke(["docs", "--cwd", project.root, "--out", "reference"]);
        expect(existsSync(join(project.root, "reference/index.md"))).toBe(true);
    });

    it("refuses a selected configuration file that changes the bindings of the default one", async () => {
        const libraries = ["Gio-2.0"];
        using project = createProject({ codegen: true, libraries });

        const select = (config: Record<string, unknown>) =>
            project.write(
                "gtkx.next.config.ts",
                `export default ${JSON.stringify({ applicationId: "org.gtkx.next", libraries, agents: { reference: false, rules: false }, ...config })};`,
            );

        const generate = () => invoke(["codegen", "--cwd", project.root, "--config", "gtkx.next.config.ts"]);
        const bindings = () => realpathSync(join(project.root, "node_modules/@gtkx/gi"));
        await invoke(["codegen", "--cwd", project.root]);
        const generated = bindings();
        select({});
        await generate();

        for (const config of [
            { libraries: ["Gio-2.0", "GdkPixbuf-2.0"] },
            { girPath: ["gir"] },
            { elements: { config: { GtkLabel: { isLazy: true } } } },
            { future: { v3NullableGetters: true } },
            { codegen: false, libraries: ["Gio-2.0", "GdkPixbuf-2.0"], $test: { codegen: true } },
        ]) {
            select(config);
            await expect(generate()).rejects.toThrow();
        }

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx({ configFile: "gtkx.next.config.ts" })] };`,
        );

        await expect(
            createVitest({ root: project.root, config: join(project.root, "vitest.config.mjs"), watch: false }),
        ).rejects.toThrow();

        expect(bindings()).toBe(generated);
        project.write("gtkx.config.ts", 'throw new Error("needs another environment");');
        select({ codegen: false });
        await generate();
        expect(bindings()).toBe(generated);
    });

    it("refuses a mode that changes the bindings of a configuration", async () => {
        const base = {
            applicationId: "org.gtkx.modes",
            libraries: ["Gio-2.0"],
            agents: { reference: false, rules: false },
        };

        using project = createProject({ codegen: true, ...base });

        const configure = (blocks: Record<string, unknown>) =>
            project.write("gtkx.config.ts", `export default ${JSON.stringify({ ...base, ...blocks })};`);

        const build = () => invoke(["build", "--cwd", project.root]);
        const bindings = () => realpathSync(join(project.root, "node_modules/@gtkx/gi"));
        project.write("src/index.ts", 'import "@gtkx/gi/gio";');
        await invoke(["codegen", "--cwd", project.root]);
        const generated = bindings();
        configure({ $production: { applicationId: "org.gtkx.modes.Release" } });
        await build();

        for (const blocks of [
            { $production: { libraries: ["GdkPixbuf-2.0"] } },
            { $production: { future: { v3NullableGetters: true } } },
            { codegen: false, $production: { codegen: true, libraries: ["GdkPixbuf-2.0"] } },
        ]) {
            configure(blocks);
            await expect(build()).rejects.toThrow();
        }

        project.write(
            "gtkx.config.ts",
            `export default ({ mode }) =>
                ({ ...${JSON.stringify(base)}, future: { v3NullableGetters: mode === "production" } });`,
        );

        await expect(build()).rejects.toThrow();
        configure({ $test: { future: { v3NullableGetters: true } } });

        project.write(
            "vitest.config.mjs",
            'import gtkx from "@gtkx/cli/vitest-plugin"; export default { plugins: [gtkx()] };',
        );

        await expect(
            createVitest({ root: project.root, config: join(project.root, "vitest.config.mjs"), watch: false }),
        ).rejects.toThrow();

        expect(bindings()).toBe(generated);
    });

    it("loads one copy of the bindings in tests after they are regenerated", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"] });

        project.write(
            "src/cancellable.ts",
            'import { Cancellable } from "@gtkx/gi/gio"; export const create = () => new Cancellable();',
        );

        const writeTest = (name: string) =>
            project.write(
                "tests/bindings.test.ts",
                `import { Cancellable } from "@gtkx/gi/gio";
                import { expect, test } from "vitest";
                import { create } from "../src/cancellable.js";
                test(${JSON.stringify(name)}, () => expect(create()).toBeInstanceOf(Cancellable));`,
            );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const runTests = async () => {
            const runner = await createVitest({
                root: project.root,
                config: join(project.root, "vitest.config.mjs"),
                watch: false,
                reporters: [],
            });

            try {
                const results = await runner.start();

                return results.testModules.map((module) => module.state());
            } finally {
                await runner.close();
            }
        };

        writeTest("creates a cancellable");
        expect(await runTests()).toEqual(["passed"]);
        await invoke(["codegen", "--cwd", project.root, "--force"]);
        writeTest("creates a cancellable after regeneration");
        expect(await runTests()).toEqual(["passed"]);
    });

    it("applies a changed React Compiler setting to the next test run", async () => {
        using project = createProject({ codegen: true });

        project.write(
            "src/reading.tsx",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            export const Reading = ({ source }: { source: { read: () => string } }) => <GtkLabel label={source.read()} />;`,
        );

        const writeTest = (expected: string) =>
            project.write(
                "tests/reading.test.tsx",
                `import { render, screen } from "@gtkx/testing";
                import { expect, test } from "vitest";
                import { Reading } from "../src/reading.js";
                test("shows ${expected} after a rerender", async () => {
                    let value = "first";
                    const source = { read: () => value };
                    const { rerender } = await render(<Reading source={source} />);
                    value = "second";
                    await rerender(<Reading source={source} />);
                    expect(await screen.findByText(${JSON.stringify(expected)})).toBeTruthy();
                });`,
            );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.tsx"] } };`,
        );

        const runTests = async () => {
            const runner = await createVitest({
                root: project.root,
                config: join(project.root, "vitest.config.mjs"),
                watch: false,
                reporters: [],
            });

            try {
                const results = await runner.start();

                return results.testModules.map((module) => module.state());
            } finally {
                await runner.close();
            }
        };

        writeTest("first");
        expect(await runTests()).toEqual(["passed"]);

        project.write(
            "gtkx.config.ts",
            `export default ${JSON.stringify({ applicationId: "org.gtkx.example", codegen: true, agents: { reference: false, rules: false }, reactCompiler: false })};`,
        );

        writeTest("second");
        expect(await runTests()).toEqual(["passed"]);
    });

    it("keeps what watch() returns current in a component that takes useForm from @gtkx/forms", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/preset-form.tsx",
            `import { EntryRow, useForm } from "@gtkx/forms";
            import { GtkButton, GtkListBox } from "@gtkx/jsx/gtk";
            export const PresetForm = () => {
                const { control, watch } = useForm({ defaultValues: { name: "" } });
                const name = watch("name").trim();
                return (
                    <GtkListBox>
                        <EntryRow control={control} name="name" title="Name" />
                        <GtkButton label="Save" sensitive={name !== ""} />
                    </GtkListBox>
                );
            };`,
        );

        project.write(
            "tests/preset-form.test.tsx",
            `import * as Gtk from "@gtkx/gi/gtk";
            import { render, screen, userEvent } from "@gtkx/testing";
            import { expect, test } from "vitest";
            import { PresetForm } from "../src/preset-form.js";
            test("enables the button once a name is typed", async () => {
                await render(<PresetForm />);
                await userEvent.type(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" }), "Ada");
                expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }).getSensitive()).toBe(true);
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.tsx"] } };`,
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

    it("gives signal handlers arrays without their lengths and dropped values under future.v3SignalHandlerArguments", async () => {
        using project = createProject({ codegen: true, future: { v3SignalHandlerArguments: true } });

        project.write(
            "tests/signals.test.tsx",
            `import * as Gdk from "@gtkx/gi/gdk";
            import * as Gio from "@gtkx/gi/gio";
            import * as GObject from "@gtkx/gi/gobject";
            import * as Gtk from "@gtkx/gi/gtk";
            import { GtkDrawingArea, GtkDropTarget } from "@gtkx/jsx/gtk";
            import { render, screen, userEvent } from "@gtkx/testing";
            import { expect, test } from "vitest";
            test("gives an open handler the files and the hint", () => {
                const app = new Gio.Application({
                    applicationId: "org.gtkx.example.Viewer",
                    flags: Gio.ApplicationFlags.HANDLES_OPEN | Gio.ApplicationFlags.NON_UNIQUE,
                });
                const calls: unknown[][] = [];
                app.on("open", (...args: unknown[]) => {
                    calls.push(args);
                });
                app.register(null);
                app.open([Gio.File.newForPath("/tmp/notes.txt")], "view");
                expect(calls).toEqual([[[expect.any(Gio.File)], "view"]]);
            });
            test("gives a drop handler the files that were dropped", async () => {
                const value = new GObject.Value();
                value.init(Gdk.FileList);
                value.setBoxed(Gdk.FileList.newFromArray([Gio.File.newForPath("/tmp/notes.txt")]));
                const dropped: unknown[] = [];
                await render(
                    <GtkDrawingArea
                        contentWidth={100}
                        contentHeight={100}
                        accessibleRole={Gtk.AccessibleRole.IMG}
                        accessibleLabel="Canvas"
                        controllers={
                            <GtkDropTarget
                                actions={Gdk.DragAction.COPY}
                                types={[Gdk.FileList]}
                                onDrop={(payload) => dropped.push(payload) > 0}
                            />
                        }
                    />,
                );
                await userEvent.drop(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Canvas" }), value);
                expect(
                    dropped.map((payload) => payload instanceof Gdk.FileList && payload.getFiles().map((file) => file.getPath())),
                ).toEqual([["/tmp/notes.txt"]]);
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.tsx"] } };`,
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

    it("rejects a search that another one cancels under future.v3CancelledSearchErrors", async () => {
        using project = createProject({
            codegen: true,
            libraries: ["GtkSource-5"],
            future: { v3CancelledSearchErrors: true },
        });

        project.write(
            "tests/search.test.ts",
            `import * as Gio from "@gtkx/gi/gio";
            import * as GtkSource from "@gtkx/gi/gtksource";
            import { expect, test } from "vitest";
            test("rejects the searches that a later one replaces", async () => {
                const buffer = new GtkSource.Buffer();
                const hay = "hay ".repeat(20_000);
                buffer.setText(hay + "needle " + hay, -1);
                const settings = new GtkSource.SearchSettings();
                settings.setSearchText("needle");
                const context = GtkSource.SearchContext.new(buffer, settings);
                const searches = await Promise.allSettled([
                    context.forwardAsync(buffer.getStartIter()),
                    context.backwardAsync(buffer.getEndIter(), null),
                    context.forwardAsync(buffer.getStartIter(), new Gio.Cancellable()),
                ]);
                const cancelled = {
                    status: "rejected",
                    reason: expect.objectContaining({ domain: Gio.ioErrorQuark(), code: Gio.IOErrorEnum.CANCELLED }),
                };
                expect(searches.slice(0, 2)).toEqual([cancelled, cancelled]);
                expect(searches[2]).toMatchObject({ status: "fulfilled", value: expect.arrayContaining([true]) });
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
    });

    it("lets interface methods meant for callers take inherited names and keeps null pointer arrays under their flags", async () => {
        using project = createProject({
            codegen: true,
            future: { v3InterfaceMethodPrecedence: true, v3NullArrayReturns: true },
        });

        project.write(
            "tests/bindings.test.ts",
            `import * as Gio from "@gtkx/gi/gio";
            import * as Gtk from "@gtkx/gi/gtk";
            import { registerClass } from "@gtkx/runtime";
            import { expect, test } from "vitest";
            test("activates an action of a window's own group by its unprefixed name", () => {
                const window = new Gtk.ApplicationWindow();
                const action = new Gio.SimpleAction({ name: "save" });
                let activations = 0;
                action.on("activate", () => {
                    activations += 1;
                });
                window.addAction(action);
                window.activateAction("save", null);
                expect(activations).toBe(1);
            });
            test("keeps the realize of Gtk.Widget, which Gtk.Native means for its implementers", () => {
                const window = new Gtk.Window();
                window.realize();
                expect(window.getRealized()).toBe(true);
            });
            test("returns null for a nullable GPtrArray that C leaves NULL", () => {
                class BareCertificateBase extends Gio.TlsCertificate {}
                const BareCertificate = registerClass(BareCertificateBase, { typeName: "ExampleBareCertificate" });
                expect(new BareCertificate().getDnsNames()).toBeNull();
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
    });

    it("compiles the components of an app and its workspace packages in tests, but not the test files", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const app = join(project.root, "workspace/apps/notes");

        project.write(
            "workspace/apps/notes/package.json",
            JSON.stringify({ name: "notes", version: "1.0.0", type: "module", dependencies: { "@studio/kit": "*" } }),
        );

        project.write(
            "workspace/apps/notes/gtkx.config.ts",
            `export default ${JSON.stringify({ applicationId: "org.gtkx.example", codegen: false, agents: { reference: false, rules: false } })};`,
        );

        project.write(
            "workspace/apps/notes/src/reading.tsx",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            export const Reading = ({ source, width = 12 }: { source: { read: () => string }; width?: number }) => (
                <GtkLabel label={source.read()} widthChars={width} />
            );`,
        );

        project.write(
            "workspace/packages/kit/package.json",
            JSON.stringify({
                name: "@studio/kit",
                type: "module",
                exports: "./src/badge.tsx",
                peerDependencies: { "@gtkx/react": "*" },
            }),
        );

        project.write(
            "workspace/packages/kit/src/badge.tsx",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            export const Badge = ({ source }: { source: { read: () => string } }) => <GtkLabel label={source.read()} />;`,
        );

        mkdirSync(join(project.root, "workspace/node_modules/@studio"), { recursive: true });
        symlinkSync("../../packages/kit", join(project.root, "workspace/node_modules/@studio/kit"), "dir");

        const writeMemoTest = (name: string, component: string, specifier: string) =>
            project.write(
                `workspace/apps/notes/tests/${name}.test.tsx`,
                `import { render, screen } from "@gtkx/testing";
                import { expect, test } from "vitest";
                import { ${component} } from "${specifier}";
                test("keeps the first reading after a rerender", async () => {
                    let value = "first";
                    const source = { read: () => value };
                    const { rerender } = await render(<${component} source={source} />);
                    value = "second";
                    await rerender(<${component} source={source} />);
                    expect(await screen.findByText("first")).toBeTruthy();
                });`,
            );

        writeMemoTest("reading", "Reading", "../src/reading.tsx");
        writeMemoTest("badge", "Badge", "@studio/kit");

        project.write(
            "workspace/apps/notes/tests/closure.test.tsx",
            `import type * as Gtk from "@gtkx/gi/gtk";
            import { GtkLabel } from "@gtkx/jsx/gtk";
            import { render } from "@gtkx/testing";
            import { expect, test } from "vitest";
            test("keeps a ref callback's closure over a test-local variable", async () => {
                let label: Gtk.Label | null = null;
                const Probe = () => (
                    <GtkLabel
                        label="probe"
                        ref={(widget) => {
                            label = widget;
                        }}
                    />
                );
                await render(<Probe />);
                expect(label).not.toBeNull();
            });`,
        );

        project.write(
            "workspace/apps/notes/vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.tsx"] } };`,
        );

        const runner = await createVitest({
            root: app,
            config: join(app, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();

            expect(
                Object.fromEntries(results.testModules.map((module) => [basename(module.moduleId), module.state()])),
            ).toEqual({ "badge.test.tsx": "passed", "closure.test.tsx": "passed", "reading.test.tsx": "passed" });
        } finally {
            await runner.close();
        }
    });

    it("keeps the agent rules in step with the generated reference", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"], agents: { rules: true } });
        const rules = () => readFileSync(join(project.root, "AGENTS.md"), "utf8");
        await invoke(["codegen", "--cwd", project.root]);
        expect(rules()).toContain("`.gtkx/reference/index.md`");
        expect(rules()).toContain("`node_modules/@gtkx/gi/<namespace>/`");
        expect(rules()).toContain("`gtkx_get_api_docs`");
        expect(rules()).toContain("`useMarkup={false}`");
        expect(existsSync(join(project.root, ".gtkx/reference/index.md"))).toBe(true);

        project.write(
            "gtkx.config.ts",
            `export default ${JSON.stringify({ applicationId: "org.gtkx.example", libraries: ["Gio-2.0"], agents: { reference: false } })};`,
        );

        await invoke(["codegen", "--cwd", project.root]);
        expect(rules()).not.toContain(".gtkx/reference");
        expect(existsSync(join(project.root, ".gtkx/reference"))).toBe(false);
    });

    it("writes a stale reference and the agent rules in commands that start together", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"], agents: { rules: true } });
        const codegen = ["codegen", "--cwd", project.root];
        await invoke(codegen);
        rmSync(join(project.root, ".gtkx/reference/.codegen-fingerprint.json"));
        project.write("AGENTS.md", "# Project rules\n");

        project.write(
            "slow-writes.mjs",
            `import fs from "node:fs";
            import { syncBuiltinESMExports } from "node:module";
            const { writeFileSync } = fs;
            const wait = (duration) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, duration);
            fs.writeFileSync = (path, ...rest) => {
                if (String(path).includes("/.gtkx/reference/")) wait(5);
                if (String(path).endsWith("/AGENTS.md")) {
                    writeFileSync(path, "");
                    wait(1000);
                }
                writeFileSync(path, ...rest);
            };
            syncBuiltinESMExports();`,
        );

        const start = () =>
            promisify(execFile)(process.execPath, [
                "--import",
                join(project.root, "slow-writes.mjs"),
                fileURLToPath(new URL("../bin/gtkx.js", import.meta.url)),
                ...codegen,
            ]);

        await Promise.all([start(), start()]);
        expect(existsSync(join(project.root, ".gtkx/reference/gtk/button.md"))).toBe(true);
        const rules = readFileSync(join(project.root, "AGENTS.md"), "utf8");
        expect(rules).toContain("# Project rules");
        expect(rules).toContain("`.gtkx/reference/index.md`");
    });

    it("documents the methods overrides declare on the element reference pages", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"] });
        await invoke(["docs", "--cwd", project.root, "--out", "reference"]);

        expect(readFileSync(join(project.root, "reference/gio/application.md"), "utf8")).toContain(
            "runAsync(argv: readonly string[] | null): Promise<number>\n",
        );
    });

    it("documents the members the bindings declare on the element reference pages", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"] });
        await invoke(["docs", "--cwd", project.root, "--out", "reference"]);
        const object = readFileSync(join(project.root, "reference/gobject/object.md"), "utf8");
        expect(object).toContain("handler: TypedSignalHandler<TThis, K>, isAfter?: boolean): SignalHandlerId\n");
        expect(object).toContain("sigName: K, ...args: SignalEmitArguments<TThis, K>):");

        expect(readFileSync(join(project.root, "reference/gio/application.md"), "utf8")).toContain(
            "constructor(props?: Gio.ApplicationConstructorProps)\n",
        );
    });

    it("documents a property's getter returning what the property reads under future.v3NullableGetters", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"], future: { v3NullableGetters: true } });
        await invoke(["docs", "--cwd", project.root, "--out", "reference"]);

        expect(readFileSync(join(project.root, "reference/gio/themed-icon.md"), "utf8")).toContain(
            "getNames(): string[] | null\n",
        );
    });

    it("generates bindings that load in a project without a direct @gtkx/cairo dependency", async () => {
        using project = createProject({ codegen: true, libraries: ["Gdk-4.0"] });
        const run = (args: string[]) => promisify(execFile)(process.execPath, args, { cwd: project.root });
        rmSync(join(project.root, "node_modules/@gtkx/cairo"));
        await run([join(project.root, "node_modules/@gtkx/cli/bin/gtkx.js"), "codegen"]);

        const { stdout } = await run([
            "--input-type=module",
            "--eval",
            'console.log(typeof (await import("@gtkx/gi/gdk")).Display);',
        ]);

        expect(stdout.trim()).toBe("function");
    });

    it("writes agent rules that a Markdown formatter leaves unchanged", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"], agents: { rules: true } });
        await invoke(["codegen", "--cwd", project.root]);
        const rules = readFileSync(join(project.root, "AGENTS.md"), "utf8");
        expect((await format("AGENTS.md", rules)).code).toBe(rules);
    });

    it("leaves agent rules that a Markdown formatter rewrapped unchanged", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"], agents: { rules: true } });
        const agentsPath = join(project.root, "AGENTS.md");
        await invoke(["codegen", "--cwd", project.root]);

        const { code: wrapped } = await format("AGENTS.md", readFileSync(agentsPath, "utf8"), {
            proseWrap: "always",
        });

        writeFileSync(agentsPath, wrapped);
        await invoke(["codegen", "--cwd", project.root]);
        expect(readFileSync(agentsPath, "utf8")).toBe(wrapped);
    });

    it("lists only the commands that the project's packages provide in the agent rules", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"], agents: { rules: true } });
        const rules = () => readFileSync(join(project.root, "AGENTS.md"), "utf8");
        const hoisted = "node_modules/.pnpm/node_modules";
        const typescriptManifest = JSON.stringify({ name: "typescript", version: "6.0.3" });
        project.write(`${hoisted}/typescript/package.json`, typescriptManifest);

        const codegen = () =>
            promisify(execFile)(
                process.execPath,
                [join(project.root, "node_modules/@gtkx/cli/bin/gtkx.js"), "codegen"],
                {
                    cwd: project.root,
                    env: { ...process.env, NODE_PATH: join(project.root, hoisted) },
                },
            );

        await codegen();
        expect(rules()).toContain("`vitest run`");
        expect(rules()).not.toContain("`tsc --noEmit`");
        project.write("node_modules/typescript/package.json", typescriptManifest);
        await codegen();
        expect(rules()).toContain("`tsc --noEmit`");
    });

    it("removes the agent rules it wrote once rules are disabled", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"], agents: { rules: true } });

        const configure = (rules: boolean) =>
            project.write(
                "gtkx.config.ts",
                `export default ${JSON.stringify({ applicationId: "org.gtkx.example", libraries: ["Gio-2.0"], agents: { rules } })};`,
            );

        const agentsPath = join(project.root, "AGENTS.md");
        const claudePath = join(project.root, "CLAUDE.md");
        await invoke(["codegen", "--cwd", project.root]);
        expect(existsSync(claudePath)).toBe(true);
        configure(false);
        await invoke(["codegen", "--cwd", project.root]);
        expect(existsSync(agentsPath)).toBe(false);
        expect(existsSync(claudePath)).toBe(false);
        project.write("AGENTS.md", "# Notes\n\nKeep this.\n");
        configure(true);
        await invoke(["codegen", "--cwd", project.root]);
        expect(readFileSync(agentsPath, "utf8")).toContain("gtkx-agent-rules");
        expect(readFileSync(agentsPath, "utf8")).toContain("https://gtkx.dev/v2/llms.txt");
        configure(false);
        await invoke(["codegen", "--cwd", project.root]);
        expect(readFileSync(agentsPath, "utf8")).toBe("# Notes\n\nKeep this.\n");
        expect(existsSync(claudePath)).toBe(true);
    });
});
