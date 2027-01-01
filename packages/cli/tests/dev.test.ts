import type { AddressInfo } from "node:net";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import {
    existsSync,
    mkdirSync,
    mkdtempDisposableSync,
    readFileSync,
    readdirSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVitest } from "vitest/node";
import { WebSocketServer } from "ws";
import { compileShared } from "./compile-shared.js";
import { invoke, startDevSession, withSession, withMcpClient, writeWidgetApp, queryWidgets } from "./invoke.js";
import { createPnpmWorkspace, createProject, linkWorkspaceBindings } from "./project.js";

const stringTable = ([, , size, ...rest]: [number, number, number, ...number[]]): string[] => {
    const table = rest.slice(0, size);
    const strings: string[] = [];

    for (let length = table.shift(); length !== undefined; length = table.shift()) {
        strings.push(String.fromCodePoint(...table.splice(0, length)));
    }

    return strings;
};

const startDevToolsFrontend = async () => {
    const server = createServer();
    const sockets = new WebSocketServer({ noServer: true });
    const connections: string[][] = [];
    const received: { event: string; payload: unknown }[] = [];
    const trees: [number, number, number, ...number[]][] = [];
    let isOpen = false;
    let attempts = 0;
    let rendererID = 0;

    server.on("upgrade", (request, socket, head) => {
        attempts += 1;

        if (!isOpen) {
            socket.destroy();

            return;
        }

        sockets.handleUpgrade(request, socket, head, (client) => {
            const names: string[] = [];
            connections.push(names);

            client.on("message", (data: Buffer) => {
                const message = JSON.parse(data.toString()) as {
                    event: string;
                    payload: [number, number, number, ...number[]];
                };

                received.push(message);

                if (message.event === "operations") {
                    [rendererID] = message.payload;
                    trees.push(message.payload);
                    names.push(...stringTable(message.payload));
                }
            });
        });
    });

    server.listen(0);
    await once(server, "listening");

    return {
        port: (server.address() as AddressInfo).port,
        connections,
        attempts: () => attempts,
        rendererID: () => rendererID,
        elementID: (name: string) => {
            for (const operations of trees) {
                const nameID = stringTable(operations).findIndex((text) => text.includes(name)) + 1;
                const changes = operations.slice(3 + operations[2]);
                const added = changes.findIndex((change, index) => change === 1 && changes[index + 5] === nameID);

                if (nameID > 0 && added !== -1) {
                    return changes[added + 1];
                }
            }

            return undefined;
        },
        payloads: (event: string) =>
            received.filter((message) => message.event === event).map(({ payload }) => payload),
        send: (event: string, payload?: unknown) => {
            for (const client of sockets.clients) {
                client.send(JSON.stringify({ event, payload }));
            }
        },
        open: () => {
            isOpen = true;
        },
        close: () => {
            isOpen = false;

            for (const client of sockets.clients) {
                client.terminate();
            }
        },
        [Symbol.asyncDispose]: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
};

const writeLegendApp = (
    project: ReturnType<typeof createProject>,
    readyPath: string,
    header: string,
    swatches: string[],
) => {
    linkWorkspaceBindings(project.root);

    project.write(
        "src/legend.tsx",
        `${header}
        import * as Gtk from "@gtkx/gi/gtk";
        import { GtkBox } from "@gtkx/jsx/gtk";
        export const widths = (legend: Gtk.Widget) => {
            const measured: number[] = [];
            for (let swatch = legend.getFirstChild(); swatch; swatch = swatch.getNextSibling()) {
                measured.push(swatch.measure(Gtk.Orientation.HORIZONTAL, -1)[0]);
            }
            return measured;
        };
        export const Legend = ({ onMap }: { onMap: (legend: Gtk.Box) => void }) => (
            <GtkBox cssClasses={["legend"]} onMap={onMap}>
                ${swatches.map((swatch) => `<GtkBox cssClasses={${swatch}} />`).join("")}
            </GtkBox>
        );`,
    );

    project.write(
        "src/index.tsx",
        `import * as Gtk from "@gtkx/gi/gtk";
        import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
        import { createRoot } from "@gtkx/react";
        import { renameSync, writeFileSync } from "node:fs";
        import { Legend, widths } from "./legend.tsx";
        const report = (legend: Gtk.Widget) => {
            writeFileSync(${JSON.stringify(`${readyPath}.tmp`)}, JSON.stringify(widths(legend)));
            renameSync(${JSON.stringify(`${readyPath}.tmp`)}, ${JSON.stringify(readyPath)});
            if (process.env.NODE_ENV === "production") process.exit(0);
        };
        createRoot().render(
            <AdwApplication applicationId="org.gtkx.example">
                <AdwApplicationWindow>
                    <Legend onMap={(legend) => void setTimeout(() => report(legend), 100)} />
                </AdwApplicationWindow>
            </AdwApplication>
        );`,
    );
};

const expectLegendWidths = async (root: string, readyPath: string, expected: number[]) => {
    const widths = () => JSON.parse(readFileSync(readyPath, "utf8")) as unknown;

    await withSession("dev", root, readyPath, () => {
        expect(widths()).toEqual(expected);

        return Promise.resolve();
    });

    rmSync(readyPath);
    await invoke(["build", "--cwd", root]);
    const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

    try {
        await promisify(execFile)(process.execPath, [join(root, "dist/bundle.mjs")], { timeout: 30_000 });
        expect(widths()).toEqual(expected);
    } finally {
        stopDisplay();
    }
};

const writePluginConfig = (project: ReturnType<typeof createProject>) => {
    project.write(
        "gtkx.config.ts",
        `import { defineConfig } from "@gtkx/config";
        const stylesheets = {
            name: "stylesheets",
            enforce: "pre" as const,
            resolveId(source: string, importer: string | undefined) {
                return source.endsWith(".scss") ? this.resolve(source.replace(".scss", ".css"), importer) : null;
            },
        };
        const notes = {
            name: "notes",
            api: {},
            transform: (code: string, id: string) =>
                id.endsWith(".note") ? "export default " + JSON.stringify(code) : undefined,
        };
        notes.api = { plugin: notes };
        export default defineConfig({
            applicationId: "org.gtkx.example",
            codegen: false,
            agents: { reference: false, rules: false },
            vite: { plugins: [stylesheets, [notes]] },
        });`,
    );
};

const writeSheetApp = (project: ReturnType<typeof createProject>, header: string) => {
    const probePath = join(project.root, "probe.json");

    writeWidgetApp(
        project,
        join(project.root, "ready.txt"),
        `import * as Gtk from "@gtkx/gi/gtk";
        import { GtkLabel } from "@gtkx/jsx/gtk";
        import { renameSync, writeFileSync } from "node:fs";
        import { useEffect, useRef } from "react";
        ${header}
        const size = (label: Gtk.Label | null, orientation: Gtk.Orientation) => label?.measure(orientation, -1)[0];
        export const Content = () => {
            const label = useRef<Gtk.Label | null>(null);
            useEffect(() => {
                const timer = setInterval(() => {
                    const observed = {
                        pid: process.pid,
                        width: size(label.current, Gtk.Orientation.HORIZONTAL),
                        height: size(label.current, Gtk.Orientation.VERTICAL),
                    };
                    writeFileSync(${JSON.stringify(probePath)} + ".tmp", JSON.stringify(observed));
                    renameSync(${JSON.stringify(probePath)} + ".tmp", ${JSON.stringify(probePath)});
                }, 100);
                return () => clearInterval(timer);
            }, []);
            return <GtkLabel ref={label} label="Probe" cssClasses={["cli-sheet"]} />;
        };`,
    );

    return () => JSON.parse(readFileSync(probePath, "utf8")) as { pid: number; width: number; height: number };
};

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("gtkx dev", () => {
    it("applies imported CSS with its relative imports and images, one with % in its file name, in development and production", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "style.json");

        project.write(
            "data/100%.png",
            Buffer.from(
                "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAABmJLR0QA/wD/AP+gvaeTAAAAFklEQVQImWPkOiHHwMDAxMDAwMDAAAALVgD0RY0W+wAAAABJRU5ErkJggg==",
                "base64",
            ),
        );

        project.write("src/styles/base.css", ".cli-css-base { min-height: 47px; }");

        project.write(
            "src/styles/theme.css",
            `@import url("./base.css");
            @define-color cli_css_probe rgb(3, 6, 9);
            .cli-css-probe { color: @cli_css_probe; min-width: 231px; background-image: url("../../data/100%.png"); }
            .cli-css-absolute { background-image: url("/org/gtkx/cssprobe/absolute.png"); }`,
        );

        project.write(
            "src/index.tsx",
            `import "./styles/theme.css";
            import * as Gdk from "@gtkx/gi/gdk";
            import * as Graphene from "@gtkx/gi/graphene";
            import * as Gsk from "@gtkx/gi/gsk";
            import * as Gtk from "@gtkx/gi/gtk";
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { GtkLabel } from "@gtkx/jsx/gtk";
            import { createRoot } from "@gtkx/react";
            import { writeFileSync } from "node:fs";
            const cornerPixel = (label: Gtk.Label) => {
                const snapshot = new Gtk.Snapshot();
                new Gtk.WidgetPaintable({ widget: label }).snapshot(snapshot, label.getWidth(), label.getHeight());
                const renderer = new Gsk.CairoRenderer();
                renderer.realizeForDisplay(label.getDisplay());
                const texture = renderer.renderTexture(snapshot.toNode(), Graphene.Rect.alloc().init(0, 0, 2, 2));
                renderer.unrealize();
                const downloader = Gdk.TextureDownloader.new(texture);
                downloader.setFormat(Gdk.MemoryFormat.R8G8B8A8);
                return [...(downloader.downloadBytes()[0].getData() ?? []).slice(0, 4)];
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.cssprobe">
                    <AdwApplicationWindow>
                        <GtkLabel label="Probe" valign={Gtk.Align.START} cssClasses={["cli-css-probe", "cli-css-base"]} onMap={(label) => {
                            setTimeout(() => {
                                const [width] = label.measure(Gtk.Orientation.HORIZONTAL, -1);
                                const [height] = label.measure(Gtk.Orientation.VERTICAL, -1);
                                writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({ width, height, pixel: cornerPixel(label) }));
                                if (process.env.NODE_ENV === "production") process.exit(0);
                            }, 100);
                        }} />
                    </AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        const style = () => JSON.parse(readFileSync(readyPath, "utf8")) as unknown;
        const expected = { width: 231, height: 47, pixel: [10, 200, 30, 255] };

        await withSession("dev", project.root, readyPath, async () => {
            await expect.poll(style).toEqual(expected);
        });

        rmSync(readyPath);
        const output = await invoke(["build", "--cwd", project.root]);
        expect(output.split("\n").filter((line) => line.includes("/org/gtkx/cssprobe/absolute.png"))).toHaveLength(1);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
            expect(style()).toEqual(expected);

            expect(
                readdirSync(join(project.root, "dist"), { recursive: true }).some((file) =>
                    String(file).endsWith(".css"),
                ),
            ).toBe(false);
        } finally {
            stopDisplay();
        }
    });

    it("ranks the stylesheets of installed and linked libraries below the app's in development and production", async () => {
        using project = createProject();
        const readyPath = join(project.root, "widths.json");

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                dependencies: { "installed-legend": "1.0.0", "linked-legend": "*" },
            }),
        );

        const library = (directory: string, name: string, swatch: string) => {
            project.write(
                `${directory}/package.json`,
                JSON.stringify({
                    name,
                    version: "1.0.0",
                    type: "module",
                    exports: "./index.js",
                    peerDependencies: { "@gtkx/react": "*" },
                }),
            );

            project.write(`${directory}/index.js`, 'import "./legend.css";');
            project.write(`${directory}/legend.css`, `.legend .${swatch} { min-width: 10px; }`);
        };

        library("node_modules/installed-legend", "installed-legend", "installed-swatch");
        library("packages/legend", "linked-legend", "linked-swatch");
        symlinkSync("../packages/legend", join(project.root, "node_modules/linked-legend"), "dir");
        project.write("src/first.css", ".legend .installed-swatch { min-width: 30px; }");
        project.write("src/last.css", ".linked-swatch { min-width: 40px; }");

        writeLegendApp(
            project,
            readyPath,
            'import "./first.css"; import "installed-legend"; import "linked-legend"; import "./last.css";',
            ['["installed-swatch"]', '["linked-swatch"]'],
        );

        await expectLegendWidths(project.root, readyPath, [30, 40]);
    });

    it("ranks the css and injectGlobal styles of installed and linked libraries below the app's in development, tests and production", async () => {
        using project = createProject();
        const readyPath = join(project.root, "widths.json");

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                dependencies: { "installed-legend": "1.0.0", "linked-legend": "*" },
            }),
        );

        const library = (directory: string, name: string, entry: string, prefix: string) => {
            project.write(
                `${directory}/package.json`,
                JSON.stringify({
                    name,
                    version: "1.0.0",
                    type: "module",
                    exports: `./${entry}`,
                    peerDependencies: { "@gtkx/css": "*", "@gtkx/react": "*" },
                }),
            );

            project.write(
                `${directory}/${entry}`,
                `import { css, cx, injectGlobal } from "@gtkx/css";
                injectGlobal\`.legend .${prefix}-global { min-width: 10px; }\`;
                export const swatch = css\`min-width: 10px;\`;
                export const own = (className) => cx(swatch, className);
                export const wrap = (className) => css\`\${className}\`;`,
            );
        };

        library("node_modules/installed-legend", "installed-legend", "index.js", "installed");
        library("packages/legend", "linked-legend", "src/index.ts", "linked");
        symlinkSync("../packages/legend", join(project.root, "node_modules/linked-legend"), "dir");

        project.write(
            "src/earlier.css",
            `.installed-global, .linked-global { min-width: 30px; }
            .installed-low, .linked-low { min-width: 32px; }
            .app-low { min-width: 33px; }`,
        );

        const swatches = (prefix: string) => [
            `["${prefix}-global"]`,
            `[${prefix}.swatch, "${prefix}-low"]`,
            `["${prefix}-global", "${prefix}-later"]`,
            `[wide, "${prefix}-global"]`,
            `cx(wide, ${prefix}.swatch)`,
            `cx(${prefix}.swatch, wide)`,
            `${prefix}.own(wide)`,
            `[composed(${prefix}.swatch)]`,
            `[${prefix}.wrap(wide)]`,
        ];

        const libraryWidths = [30, 32, 34, 31, 31, 31, 31, 10, 31];
        const expected = [...libraryWidths, ...libraryWidths, 10];

        writeLegendApp(
            project,
            readyPath,
            `import "./earlier.css";
            import * as installed from "installed-legend";
            import * as linked from "linked-legend";
            import { css, cx, injectGlobal } from "@gtkx/css";
            injectGlobal\`.installed-later, .linked-later { min-width: 34px; }\`;
            const wide = css\`min-width: 31px;\`;
            const same = css\`min-width: 10px;\`;
            const composed = (className: string) => css\`\${className}\`;`,
            [...swatches("installed"), ...swatches("linked"), '[same, "app-low"]'],
        );

        project.write(
            "tests/legend.test.tsx",
            `import { render } from "@gtkx/testing";
            import { expect, test } from "vitest";
            import { Legend, widths } from "../src/legend.tsx";
            test("ranks the library styles below the app's", async () => {
                const mapped = Promise.withResolvers();
                await render(<Legend onMap={mapped.resolve} />);
                const legend = await mapped.promise;
                await expect.poll(() => widths(legend)).toEqual(${JSON.stringify(expected)});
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

        await expectLegendWidths(project.root, readyPath, expected);
    });

    it("ranks the styles of an app inside its library's directory above the library's in development and production", async () => {
        using library = createProject();
        const root = join(library.root, "example");
        const readyPath = join(root, "widths.json");

        library.write(
            "package.json",
            JSON.stringify({
                name: "nested-legend",
                version: "1.0.0",
                type: "module",
                exports: "./index.js",
                peerDependencies: { "@gtkx/css": "*", "@gtkx/react": "*" },
            }),
        );

        library.write(
            "index.js",
            `import "./legend.css";
            import { injectGlobal } from "@gtkx/css";
            injectGlobal\`.legend .called { min-width: 10px; }\`;`,
        );

        library.write("legend.css", ".legend .imported { min-width: 10px; }");

        const app = {
            ...library,
            root,
            write: (path: string, content: string | Buffer) => {
                library.write(`example/${path}`, content);
            },
        };

        app.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                dependencies: { "nested-legend": "file:.." },
            }),
        );

        app.write("gtkx.config.ts", readFileSync(join(library.root, "gtkx.config.ts"), "utf8"));
        mkdirSync(join(root, "node_modules"));
        symlinkSync("../../node_modules/@gtkx", join(root, "node_modules/@gtkx"), "dir");
        symlinkSync("../..", join(root, "node_modules/nested-legend"), "dir");
        app.write("src/app.css", ".imported { min-width: 30px; }");

        writeLegendApp(
            app,
            readyPath,
            `import "./app.css";
            import "nested-legend";
            import { injectGlobal } from "@gtkx/css";
            injectGlobal\`.called { min-width: 40px; }\`;`,
            ['["imported"]', '["called"]'],
        );

        await expectLegendWidths(root, readyPath, [30, 40]);
    });

    it("applies imported CSS in a project that does not list @gtkx/css in development, tests and production", async () => {
        using project = createProject();
        const readyPath = join(project.root, "widths.json");
        rmSync(join(project.root, "node_modules/@gtkx/css"));
        project.write("src/theme.css", ".legend .unlisted-swatch { min-width: 30px; }");
        writeLegendApp(project, readyPath, 'import "./theme.css";', ['["unlisted-swatch"]']);

        project.write(
            "tests/legend.test.tsx",
            `import { render } from "@gtkx/testing";
            import { expect, test } from "vitest";
            import { Legend, widths } from "../src/legend.tsx";
            test("applies the imported stylesheet", async () => {
                const mapped = Promise.withResolvers();
                await render(<Legend onMap={mapped.resolve} />);
                const legend = await mapped.promise;
                await expect.poll(() => widths(legend)).toEqual([30]);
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

        await expectLegendWidths(project.root, readyPath, [30]);
    });

    it("applies the Vite plugins of gtkx.config.ts before GTKX's own in development, tests and production", async () => {
        using project = createProject();
        const readyPath = join(project.root, "widths.json");
        writePluginConfig(project);
        project.write("src/theme.css", ".legend .noted-swatch { min-width: 30px; }");
        project.write("src/swatch.note", "noted-swatch");

        writeLegendApp(
            project,
            readyPath,
            `import "./theme.scss";
            import swatch from "./swatch.note";`,
            ["[swatch]"],
        );

        project.write(
            "tests/legend.test.tsx",
            `import { render } from "@gtkx/testing";
            import { expect, test } from "vitest";
            import { Legend, widths } from "../src/legend.tsx";
            test("loads the files that the plugins handle", async () => {
                const mapped = Promise.withResolvers();
                await render(<Legend onMap={mapped.resolve} />);
                const legend = await mapped.promise;
                await expect.poll(() => widths(legend)).toEqual([30]);
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default {
                plugins: [gtkx({ root: import.meta.dirname })],
                test: { include: ["tests/*.test.tsx"] },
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

        await expectLegendWidths(project.root, readyPath, [30]);
    });

    it("refuses to run tests from another directory without the Vite plugins of gtkx.config.ts", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        writePluginConfig(project);

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()] };`,
        );

        const start = createVitest({
            root: project.root,
            config: join(project.root, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        await expect(start).rejects.toThrow();
    });

    it("only quits an application that relaunches in a test, so the test process ends", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const exitedPath = join(project.root, "exited.txt");

        project.write(
            "tests/restart.test.tsx",
            `import { GtkButton } from "@gtkx/jsx/gtk";
            import { relaunch } from "@gtkx/react";
            import { render, screen, userEvent } from "@gtkx/testing";
            import { writeFileSync } from "node:fs";
            import { expect, test } from "vitest";
            test("restarts", async () => {
                await render(<GtkButton label="Restart Now" onClicked={relaunch} />);
                await userEvent.click(screen.getByText("Restart Now"));
                expect(screen.queryByText("Restart Now")).toBeNull();
                process.once("exit", () => writeFileSync(${JSON.stringify(exitedPath)}, "exited"));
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

        await expect.poll(() => existsSync(exitedPath)).toBe(true);
    });

    it("transforms cached modules again when a plugin in gtkx.config.ts changes", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        const run = async (text: string) => {
            project.write(
                "gtkx.config.ts",
                `const notes = {
                    name: "notes",
                    transform: (code, id) =>
                        id.endsWith(".note") ? ${JSON.stringify(`export default ${JSON.stringify(text)}`)} : undefined,
                };
                export default { applicationId: "org.gtkx.example", codegen: false, vite: { plugins: [notes] } };`,
            );

            const runner = await createVitest({
                root: project.root,
                config: join(project.root, "vitest.config.mjs"),
                watch: false,
                reporters: [],
                env: { EXPECTED_NOTE: text },
            });

            try {
                const results = await runner.start();

                return results.testModules.map((module) => module.state());
            } finally {
                await runner.close();
            }
        };

        project.write("src/a.note", "note");

        project.write(
            "tests/note.test.ts",
            `import { expect, test } from "vitest";
            import note from "../src/a.note";
            test("loads the note", () => expect(note).toBe(process.env.EXPECTED_NOTE));`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default {
                plugins: [gtkx({ root: import.meta.dirname })],
                test: { include: ["tests/*.test.ts"], fsModuleCache: true },
            };`,
        );

        expect(await run("first")).toEqual(["passed"]);
        expect(await run("second")).toEqual(["passed"]);
    });

    it("loads the assets that a cached test module imports", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        project.write("data/probe.ttf", readFileSync(new URL("fixtures/probe.ttf", import.meta.url)));
        project.write("data/probe.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>');
        project.write("data/notes.txt", "notes");

        project.write(
            "tests/assets.test.ts",
            `import { FontMap } from "@gtkx/gi/pangocairo";
            import { readFileSync } from "node:fs";
            import { expect, test } from "vitest";
            import family from "../data/probe.ttf?font";
            import iconName from "../data/probe.svg?icon=gtkx-cached-probe";
            import resourcePath from "../data/notes.txt?resource";
            import notesPath from "../data/notes.txt?url";
            test("loads the assets", () => {
                expect(FontMap.getDefault().listFamilies().map((item) => item.getName())).toContain(family);
                expect(iconName).toBe("gtkx-cached-probe");
                expect(resourcePath).toBe("/org/gtkx/example/data/notes.txt");
                expect(readFileSync(notesPath, "utf8")).toBe("notes");
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default {
                plugins: [gtkx({ root: import.meta.dirname })],
                test: { include: ["tests/*.test.ts"], fsModuleCache: true },
            };`,
        );

        const run = async () => {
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

        expect(await run()).toEqual(["passed"]);
        expect(await run()).toEqual(["passed"]);
    });

    it.each([
        { name: "merges and reports", future: {}, expected: "merged", isReported: true },
        { name: "ignores", future: { v3IgnoredViteConfig: true }, expected: "ignored", isReported: false },
    ])("$name a project's vite.config.ts in development and production with $future", async (options) => {
        using project = createProject({ future: options.future });
        const readyPath = join(project.root, "outcome.txt");
        project.write("vite.config.ts", 'export default { define: { VITE_CONFIG: JSON.stringify("merged") } };');

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(readyPath)}, typeof VITE_CONFIG === "string" ? VITE_CONFIG : "ignored");
            if (process.env.NODE_ENV !== "production") setInterval(() => {}, 1000);`,
        );

        linkWorkspaceBindings(project.root);
        const session = startDevSession(project.root);
        await expect.poll(() => existsSync(readyPath) && readFileSync(readyPath, "utf8")).toBe(options.expected);
        await session.stop();
        rmSync(readyPath);
        const production = await invoke(["build", "--cwd", project.root]);
        await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
        expect(readFileSync(readyPath, "utf8")).toBe(options.expected);

        expect([session.output(), production].map((output) => output.includes("vite.config.ts"))).toEqual([
            options.isReported,
            options.isReported,
        ]);
    });

    it("makes the fonts that installed and linked packages import available in development, tests and production", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const root = join(project.root, "apps/recipes");
        const readyPath = join(root, "families.json");

        project.write(
            "apps/recipes/gtkx.config.ts",
            'export default { applicationId: "org.gtkx.example", codegen: false };',
        );

        project.write(
            "apps/recipes/package.json",
            JSON.stringify({
                name: "recipes",
                version: "1.0.0",
                type: "module",
                dependencies: { "installed-theme": "1.0.0", "linked-theme": "*" },
            }),
        );

        const theme = (directory: string, name: string, entry: string, manifest: Record<string, unknown>) => {
            project.write(
                `${directory}/package.json`,
                JSON.stringify({ name, version: "1.0.0", type: "module", exports: `./${entry}`, ...manifest }),
            );

            project.write(`${directory}/${entry}`, `export { default } from "../fonts/${name}.ttf?font";`);

            project.write(
                `${directory}/fonts/${name}.ttf`,
                readFileSync(new URL("fixtures/probe.ttf", import.meta.url)),
            );
        };

        theme("node_modules/installed-theme", "installed-theme", "dist/index.js", {
            peerDependencies: { "@gtkx/react": "*" },
        });

        theme("packages/theme", "linked-theme", "src/index.ts", {});
        symlinkSync("../packages/theme", join(project.root, "node_modules/linked-theme"), "dir");

        project.write(
            "apps/recipes/src/fonts.ts",
            `import { FontMap } from "@gtkx/gi/pangocairo";
            import installed from "installed-theme";
            import linked from "linked-theme";
            export const areListed = () => {
                const families = FontMap.getDefault().listFamilies().map((family) => family.getName());
                return [installed, linked].map((family) => families.includes(family));
            };`,
        );

        project.write(
            "apps/recipes/src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { writeFileSync } from "node:fs";
            import { areListed } from "./fonts.ts";
            const report = () => {
                writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify(areListed()));
                if (process.env.NODE_ENV === "production") process.exit(0);
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow onMap={report} />
                </AdwApplication>
            );`,
        );

        project.write(
            "apps/recipes/tests/fonts.test.ts",
            `import { expect, test } from "vitest";
            import { areListed } from "../src/fonts.ts";
            test("lists the fonts", () => {
                expect(areListed()).toEqual([true, true]);
            });`,
        );

        project.write(
            "apps/recipes/vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const runner = await createVitest({
            root,
            config: join(root, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }

        const listed = () => JSON.parse(readFileSync(readyPath, "utf8")) as unknown;

        await withSession("dev", root, readyPath, async () => {
            await expect.poll(listed).toEqual([true, true]);
        });

        rmSync(readyPath);
        await invoke(["build", "--cwd", root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            await promisify(execFile)(process.execPath, [join(root, "dist/bundle.mjs")], { timeout: 30_000 });
            expect(listed()).toEqual([true, true]);
        } finally {
            stopDisplay();
        }
    });

    it("gives playbin silent, windowless default sinks that start at once in headless development and tests", async () => {
        using project = createProject({ codegen: true, libraries: ["Gst-1.0"] });
        const reportPath = (name: string) => join(project.root, `${name}.json`);
        vi.stubEnv("DISPLAY", ":147");

        project.write(
            "src/sinks.ts",
            `import * as Gst from "@gtkx/gi/gst";
            import { readFileSync, renameSync, writeFileSync } from "node:fs";
            import { pathToFileURL } from "node:url";
            const ELEMENTS = ["videotestsrc", "audiotestsrc", "theoraenc", "vorbisenc", "oggmux", "playbin"];
            const TIMEOUT = 10n * Gst.SECOND;
            const leafSinks = (bin: Gst.Bin) => {
                const names: string[] = [];
                const iterator = bin.iterateRecurse();
                for (let [result, element] = iterator.next(); result === Gst.IteratorResult.OK; [result, element] = iterator.next()) {
                    const factory = element instanceof Gst.Element && !(element instanceof Gst.Bin) ? element.getFactory() : null;
                    if (factory?.getMetadata("klass")?.includes("Sink")) names.push(factory.getName());
                }
                return names;
            };
            const playbinSinks = (clip: string) => {
                if (!ELEMENTS.every((name) => Gst.ElementFactory.find(name) !== null)) return { sinks: [], seconds: 0 };
                const encoder = Gst.parseLaunch(
                    "videotestsrc num-buffers=1 ! theoraenc ! oggmux name=mux ! filesink location=" + JSON.stringify(clip) +
                        " audiotestsrc num-buffers=1 ! vorbisenc ! mux.",
                );
                encoder.setState(Gst.State.PLAYING);
                encoder.getBus()?.timedPopFiltered(TIMEOUT, Gst.MessageType.EOS | Gst.MessageType.ERROR);
                encoder.setState(Gst.State.NULL);
                const playbin = Gst.parseLaunch("playbin uri=" + pathToFileURL(clip).href);
                const started = performance.now();
                playbin.setState(Gst.State.PAUSED);
                playbin.getState(TIMEOUT);
                const seconds = (performance.now() - started) / 1000;
                const sinks = playbin instanceof Gst.Bin ? leafSinks(playbin) : [];
                playbin.setState(Gst.State.NULL);
                return { sinks, seconds };
            };
            export const reportSinks = (name: string) => {
                const path = new URL("../" + name + ".json", import.meta.url).pathname;
                const report = {
                    ...playbinSinks(path.replace(/json$/, "ogg")),
                    gtk3: readFileSync("/proc/self/maps", "utf8").includes("libgtk-3.so"),
                    display: process.env.DISPLAY ?? null,
                };
                writeFileSync(path + ".tmp", JSON.stringify(report));
                renameSync(path + ".tmp", path);
            };`,
        );

        project.write(
            "src/index.ts",
            `import { reportSinks } from "./sinks.ts";
            reportSinks("dev");
            setInterval(() => {}, 1000);`,
        );

        project.write(
            "tests/sinks.test.ts",
            `import { test } from "vitest";
            import { reportSinks } from "../src/sinks.ts";
            test("reports the default sinks", () => {
                reportSinks("vitest");
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const expectSilentSinks = (name: string) => {
            const report = JSON.parse(readFileSync(reportPath(name), "utf8")) as { sinks: string[]; seconds: number };
            expect(report.sinks.filter((sink) => !sink.startsWith("fake"))).toEqual([]);
            expect(report.seconds).toBeLessThan(4);
            expect(report).toMatchObject({ gtk3: false, display: null });
        };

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

        expectSilentSinks("vitest");

        await withSession("dev", project.root, reportPath("dev"), () => {
            expectSilentSinks("dev");

            return Promise.resolve();
        });
    });

    it("keeps GTK's rendering and debug variables from the shell in headless development", async () => {
        using project = createProject();
        const reportPath = join(project.root, "environment.json");

        const fromShell = {
            GDK_DEBUG: "misc",
            GDK_DISABLE: "vulkan,dmabuf",
            GSK_DEBUG: "renderer",
            GSK_RENDERER: "gl",
            GTK_DEBUG: "actions",
        };

        for (const [name, value] of Object.entries(fromShell)) {
            vi.stubEnv(name, value);
        }

        project.write(
            "src/index.ts",
            `import { renameSync, writeFileSync } from "node:fs";
            const path = ${JSON.stringify(reportPath)};
            const names = ${JSON.stringify([...Object.keys(fromShell), "GDK_BACKEND", "GSETTINGS_BACKEND"])};
            writeFileSync(path + ".tmp", JSON.stringify(Object.fromEntries(names.map((name) => [name, process.env[name] ?? null]))));
            renameSync(path + ".tmp", path);
            setInterval(() => {}, 1000);`,
        );

        await withSession("dev", project.root, reportPath, () => {
            expect(JSON.parse(readFileSync(reportPath, "utf8"))).toEqual({
                ...fromShell,
                GDK_BACKEND: "wayland",
                GSETTINGS_BACKEND: "memory",
            });

            return Promise.resolve();
        });
    });

    it("runs workers with asset imports in development, tests and production, restarts for their edits and rejects web worker imports", async () => {
        using project = createProject();
        using shared = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-shared-"));
        const readyPath = join(project.root, "worker.json");
        const sourcePath = join(project.root, "data/notes.txt");
        const sharedPath = join(shared.path, "index.ts");

        const workerSource = `import { readFileSync } from "node:fs";
            import { parentPort } from "node:worker_threads";
            import { label } from "@example/shared";
            import notesPath from "../../data/notes.txt?url";
            import notes from "../../data/notes.txt?raw";
            import notesData from "../../data/notes.txt?inline";
            import stylesheet from "../../data/page.css?inline";
            parentPort?.postMessage({ path: notesPath, text: readFileSync(notesPath, "utf8"), raw: notes, inline: notesData, stylesheet, label });`;

        writeFileSync(
            join(shared.path, "package.json"),
            JSON.stringify({ name: "@example/shared", type: "module", exports: "./index.ts" }),
        );

        writeFileSync(sharedPath, 'export const label = "shared";');
        mkdirSync(join(project.root, "node_modules/@example"));
        symlinkSync(shared.path, join(project.root, "node_modules/@example/shared"), "dir");
        project.write("data/notes.txt", "worker asset");
        project.write("data/page.css", "body { color: red; }\n");
        project.write("src/workers/read.ts", workerSource);

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            import { Worker } from "node:worker_threads";
            const worker = new Worker(new URL("./workers/read.ts", import.meta.url));
            worker.once("message", (result) => writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify(result)));
            worker.once("error", (error) => writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({ error: String(error) })));`,
        );

        project.write(
            "tests/worker.test.ts",
            `import { fileURLToPath } from "node:url";
            import { Worker } from "node:worker_threads";
            import { expect, test } from "vitest";
            test("reads an asset URL in a worker", async () => {
                const worker = new Worker(new URL("../src/workers/read.ts", import.meta.url));
                const result = await new Promise((resolve, reject) => {
                    worker.once("message", resolve);
                    worker.once("error", reject);
                });
                expect(result).toEqual({
                    path: fileURLToPath(new URL("../data/notes.txt", import.meta.url)),
                    text: "worker asset",
                    raw: "worker asset",
                    inline: "data:text/plain;base64,d29ya2VyIGFzc2V0",
                    stylesheet: "body { color: red; }\\n",
                    label: "shared",
                });
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const result = () => JSON.parse(readFileSync(readyPath, "utf8")) as Record<string, string>;

        await withSession("dev", project.root, readyPath, async () => {
            await expect.poll(result).toEqual({
                path: sourcePath,
                text: "worker asset",
                raw: "worker asset",
                inline: "data:text/plain;base64,d29ya2VyIGFzc2V0",
                stylesheet: "body { color: red; }\n",
                label: "shared",
            });

            project.write("data/notes.txt", "edited asset");

            await expect.poll(result).toEqual({
                path: sourcePath,
                text: "edited asset",
                raw: "edited asset",
                inline: "data:text/plain;base64,ZWRpdGVkIGFzc2V0",
                stylesheet: "body { color: red; }\n",
                label: "shared",
            });

            project.write("data/notes.txt", "worker asset");
            await expect.poll(result).toMatchObject({ raw: "worker asset" });
            writeFileSync(sharedPath, 'export const label = "edited shared";');
            await expect.poll(result).toMatchObject({ label: "edited shared" });
            writeFileSync(sharedPath, 'export const label = "shared";');
            await expect.poll(result).toMatchObject({ label: "shared" });
            rmSync(readyPath);
            project.write("src/workers/read.ts", workerSource);
            await expect.poll(() => existsSync(readyPath)).toBe(true);
        });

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

        rmSync(readyPath);
        await invoke(["build", "--cwd", project.root]);
        await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
        expect(result().text).toBe("worker asset");
        expect(result().raw).toBe("worker asset");
        expect(result().inline).toBe("data:text/plain;base64,d29ya2VyIGFzc2V0");
        expect(result().stylesheet).toBe("body { color: red; }\n");
        expect(result().label).toBe("shared");
        expect(result().path).toMatch(new RegExp(`^${RegExp.escape(join(project.root, "dist"))}/`));

        for (const query of ["worker", "sharedworker"]) {
            project.write("src/index.ts", `import ReadWorker from "./workers/read.ts?${query}";\nnew ReadWorker();`);
            await expect(invoke(["build", "--cwd", project.root])).rejects.toThrow();
        }
    });

    it("gives a library the path of a worker imported with ?worker&url in development, tests and production, restarting for its edits", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.json");
        const workerPath = join(project.root, "src/workers/power.ts");

        const poolSource = `import { Worker } from "node:worker_threads";
            export const run = (path, value) =>
                new Promise((resolve, reject) => {
                    const worker = new Worker(path, { workerData: value });
                    worker.once("message", resolve);
                    worker.once("error", reject);
                });`;

        for (const [name, source] of [
            ["pool", poolSource],
            ["math", "export const power = (base, exponent) => base ** exponent;"],
        ]) {
            project.write(
                `node_modules/@studio/${name}/package.json`,
                JSON.stringify({ name: `@studio/${name}`, version: "1.0.0", type: "module", exports: "./index.js" }),
            );

            project.write(`node_modules/@studio/${name}/index.js`, source ?? "");
        }

        project.write("src/workers/exponent.ts", "export const exponent = 2;");

        project.write(
            "src/workers/power.ts",
            `import { parentPort, workerData } from "node:worker_threads";
            import { power } from "@studio/math";
            import { exponent } from "./exponent.js";
            import ownPath from "./power.ts?worker&url";
            parentPort?.postMessage({ path: ownPath, result: power(workerData, exponent) });`,
        );

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            import { run } from "@studio/pool";
            import powerPath from "./workers/power.js?worker&url";
            run(powerPath, 7).then((reply) =>
                writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({ ...reply, imported: powerPath })),
            );`,
        );

        project.write(
            "tests/power.test.ts",
            `import { fileURLToPath } from "node:url";
            import { run } from "@studio/pool";
            import { expect, test } from "vitest";
            import powerPath from "../src/workers/power.ts?worker&url";
            test("runs the worker", async () => {
                const path = fileURLToPath(new URL("../src/workers/power.ts", import.meta.url));
                expect(powerPath).toBe(path);
                expect(await run(powerPath, 7)).toEqual({ path, result: 49 });
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const reply = () => JSON.parse(readFileSync(readyPath, "utf8")) as Record<string, unknown>;

        await withSession("dev", project.root, readyPath, async () => {
            await expect.poll(reply).toEqual({ path: workerPath, imported: workerPath, result: 49 });
            project.write("src/workers/exponent.ts", "export const exponent = 3;");
            await expect.poll(reply).toMatchObject({ result: 343 });
            project.write("src/workers/exponent.ts", "export const exponent = 2;");
            await expect.poll(reply).toMatchObject({ result: 49 });
        });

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

        rmSync(readyPath);
        await invoke(["build", "--cwd", project.root]);
        rmSync(join(project.root, "node_modules/@studio"), { recursive: true });
        await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
        const { path, imported, result } = reply();
        expect(result).toBe(49);
        expect(path).toBe(imported);
        expect(imported).toMatch(new RegExp(`^${RegExp.escape(join(project.root, "dist"))}/`));
    });

    it("restarts a worker whose source changed after the worker read it but before the dev server watched it", async () => {
        using project = createProject();
        using shared = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-shared-"));
        const loadedPath = join(project.root, "loaded.txt");
        const editedPath = join(project.root, "edited");
        const resultPath = join(project.root, "result.txt");

        writeFileSync(
            join(shared.path, "package.json"),
            JSON.stringify({ name: "@example/shared", type: "module", exports: "./index.ts" }),
        );

        writeFileSync(join(shared.path, "index.ts"), 'export const label = "loaded";');
        mkdirSync(join(project.root, "node_modules/@example"));
        symlinkSync(shared.path, join(project.root, "node_modules/@example/shared"), "dir");

        project.write(
            "src/workers/read.ts",
            `import { writeFileSync } from "node:fs";
            import { parentPort } from "node:worker_threads";
            import { label } from "@example/shared";
            writeFileSync(${JSON.stringify(loadedPath)}, label);
            parentPort?.postMessage(label);`,
        );

        project.write(
            "src/index.ts",
            `import { existsSync, writeFileSync } from "node:fs";
            import { Worker } from "node:worker_threads";
            const worker = new Worker(new URL("./workers/read.ts", import.meta.url));
            worker.once("message", (label) => writeFileSync(${JSON.stringify(resultPath)}, label));
            const pause = new Int32Array(new SharedArrayBuffer(4));
            while (!existsSync(${JSON.stringify(editedPath)})) Atomics.wait(pause, 0, 0, 10);`,
        );

        await withSession("dev", project.root, loadedPath, async () => {
            writeFileSync(join(shared.path, "index.ts"), 'export const label = "edited";');
            writeFileSync(editedPath, "");
            await expect.poll(() => existsSync(resultPath) && readFileSync(resultPath, "utf8")).toBe("edited");
        });
    });

    it("restarts workers that loaded different versions of a source before the dev server watched it", async () => {
        using project = createProject();
        using shared = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-shared-"));
        const sourcePath = join(shared.path, "index.ts");
        const projectPath = (name: string) => join(project.root, name);

        writeFileSync(
            join(shared.path, "package.json"),
            JSON.stringify({ name: "@example/shared", type: "module", exports: "./index.ts" }),
        );

        writeFileSync(sourcePath, 'export const label = "first";');
        mkdirSync(join(project.root, "node_modules/@example"));
        symlinkSync(shared.path, join(project.root, "node_modules/@example/shared"), "dir");

        project.write(
            "src/workers/read.ts",
            `import { writeFileSync } from "node:fs";
            import { join } from "node:path";
            import { parentPort, workerData } from "node:worker_threads";
            import { label } from "@example/shared";
            writeFileSync(join(${JSON.stringify(project.root)}, "loaded-" + workerData), label);
            parentPort?.postMessage(label);`,
        );

        project.write(
            "src/index.ts",
            `import { existsSync, writeFileSync } from "node:fs";
            import { join } from "node:path";
            import { Worker } from "node:worker_threads";
            const pause = new Int32Array(new SharedArrayBuffer(4));
            for (const name of ["first", "second"]) {
                const worker = new Worker(new URL("./workers/read.ts", import.meta.url), { workerData: name });
                worker.once("message", (label) => writeFileSync(join(${JSON.stringify(project.root)}, "result-" + name), label));
                while (!existsSync(join(${JSON.stringify(project.root)}, "edited-" + name))) Atomics.wait(pause, 0, 0, 10);
            }`,
        );

        await withSession("dev", project.root, projectPath("loaded-first"), async () => {
            writeFileSync(sourcePath, 'export const label = "second";');
            writeFileSync(projectPath("edited-first"), "");
            await expect.poll(() => existsSync(projectPath("loaded-second"))).toBe(true);
            writeFileSync(sourcePath, 'export const label = "first";');
            writeFileSync(projectPath("edited-second"), "");

            await expect
                .poll(
                    () =>
                        existsSync(projectPath("result-second")) && readFileSync(projectPath("result-second"), "utf8"),
                )
                .toBe("first");
        });
    });

    it("loads workers and forked children by the .js names of their sources in development, tests and production", async () => {
        using project = createProject();
        const readyPath = join(project.root, "replies.json");
        const expected = { worker: "label.ts", existing: "plain.js", child: "label.ts" };
        project.write("src/label.ts", 'export const label: string = "label.ts";');

        project.write(
            "src/workers/labelled.ts",
            'import { parentPort } from "node:worker_threads";\nimport { label } from "../label.js";\nparentPort?.postMessage(label);',
        );

        project.write(
            "src/workers/plain.ts",
            'import { parentPort } from "node:worker_threads";\nparentPort?.postMessage("plain.ts");',
        );

        project.write(
            "src/workers/plain.js",
            'import { parentPort } from "node:worker_threads";\nparentPort?.postMessage("plain.js");',
        );

        project.write("src/child.ts", 'import { label } from "./label.js";\nprocess.send?.(label);');

        project.write(
            "src/replies.ts",
            `import { type ChildProcess, fork } from "node:child_process";
            import { Worker } from "node:worker_threads";
            const reply = (source: ChildProcess | Worker) =>
                new Promise<string>((resolve, reject) => {
                    source.once("message", (value) => resolve(String(value)));
                    source.once("error", reject);
                    source.once("exit", (code) => reject(new Error("exited with " + String(code))));
                });
            export const replies = async () => {
                const [worker, existing, child] = await Promise.all(
                    [
                        new Worker(new URL("./workers/labelled.js", import.meta.url)),
                        new Worker(new URL("./workers/plain.js", import.meta.url)),
                        fork(new URL("./child.js", import.meta.url)),
                    ].map(reply),
                );
                return { worker, existing, child };
            };`,
        );

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            import { replies } from "./replies.ts";
            const result = await replies().catch((error: unknown) => ({ error: String(error) }));
            writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify(result));`,
        );

        project.write(
            "tests/replies.test.ts",
            `import { expect, test } from "vitest";
            import { replies } from "../src/replies.ts";
            test("loads workers and forked children by their .js names", async () => {
                expect(await replies()).toEqual(${JSON.stringify(expected)});
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const result = () => JSON.parse(readFileSync(readyPath, "utf8")) as unknown;

        await withSession("dev", project.root, readyPath, async () => {
            await expect.poll(result).toEqual(expected);
        });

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

        rmSync(readyPath);
        await invoke(["build", "--cwd", project.root]);
        await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
        expect(result()).toEqual(expected);
    });

    it("runs JSX in workers and forked children in development, tests and production", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "replies.json");
        const expected = { worker: "Ada", child: "Ada" };

        project.write(
            "src/greeting.tsx",
            `import type { ReactElement } from "react";
            export const greeting = (name: string): ReactElement<{ name: string }> => <greeting name={name} />;`,
        );

        project.write(
            "src/worker.ts",
            `import { parentPort } from "node:worker_threads";
            import { greeting } from "./greeting.js";
            parentPort?.postMessage(greeting("Ada").props.name);`,
        );

        project.write(
            "src/preview.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { greeting } from "./greeting.tsx";
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example.Preview">
                    <AdwApplicationWindow
                        title={greeting("Ada").props.name}
                        onMap={(window) => process.send?.(window.getTitle())}
                    />
                </AdwApplication>,
            );`,
        );

        project.write(
            "src/replies.ts",
            `import { type ChildProcess, fork } from "node:child_process";
            import { Worker } from "node:worker_threads";
            const reply = (source: ChildProcess | Worker) =>
                new Promise<string>((resolve, reject) => {
                    source.once("message", (value) => resolve(String(value)));
                    source.once("error", reject);
                    source.once("exit", (code) => reject(new Error("exited with " + String(code))));
                });
            export const replies = async () => {
                const child = fork(new URL("./preview.tsx", import.meta.url));
                try {
                    const worker = new Worker(new URL("./worker.ts", import.meta.url));
                    const [workerReply, childReply] = await Promise.all([worker, child].map(reply));
                    return { worker: workerReply, child: childReply };
                } finally {
                    child.kill();
                }
            };`,
        );

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            import { replies } from "./replies.ts";
            const result = await replies().catch((error: unknown) => ({ error: String(error) }));
            writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify(result));`,
        );

        project.write(
            "tests/replies.test.ts",
            `import { expect, test } from "vitest";
            import { replies } from "../src/replies.ts";
            test("runs JSX in a worker and a forked child", async () => {
                expect(await replies()).toEqual(${JSON.stringify(expected)});
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const result = () => JSON.parse(readFileSync(readyPath, "utf8")) as unknown;
        await withSession("dev", project.root, readyPath, () => Promise.resolve());
        expect(result()).toEqual(expected);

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

        rmSync(readyPath);
        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
            expect(result()).toEqual(expected);
        } finally {
            stopDisplay();
        }
    });

    it("reports the source lines of errors in a worker's JSX files, and rejects the ones that do not parse", async () => {
        using project = createProject();

        project.write(
            "src/fail.tsx",
            `type Props = {
                name: string;
            };
            export const fail = ({ name }: Props) => {
                throw new Error(name, { cause: <b /> });
            };`,
        );

        project.write("src/broken.tsx", "export const broken = <a></b>;");

        project.write(
            "src/failing.ts",
            `import { parentPort } from "node:worker_threads";
            import { fail } from "./fail.tsx";
            try {
                fail({ name: "expected" });
            } catch (error) {
                parentPort?.postMessage((error as Error).stack);
            }`,
        );

        project.write(
            "tests/fail.test.ts",
            `import { once } from "node:events";
            import { Worker } from "node:worker_threads";
            import { expect, test } from "vitest";
            test("names the line of the source", async () => {
                const [stack] = await once(new Worker(new URL("../src/failing.ts", import.meta.url)), "message");
                expect(stack).toContain("src/fail.tsx:5:");
            });
            test("rejects a file that does not parse", async () => {
                await expect(once(new Worker(new URL("../src/broken.tsx", import.meta.url)), "exit")).rejects.toThrow();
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

    it("gives workers and forked children the main thread's configuration, environment, translations and file imports in development, tests and production", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "replies.json");
        const greeting = "Bonjour, Ada !";

        const files = {
            captions: "captions of a package",
            notes: "notes",
            notesData: "data:text/plain;base64,bm90ZXM=",
            reportUrl: "https://example.com",
        };

        vi.stubEnv("LANG", "fr_FR.UTF-8");
        vi.stubEnv("LC_ALL", "fr_FR.UTF-8");
        vi.stubEnv("LANGUAGE", "fr");
        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));

        project.write(
            "node_modules/captions/package.json",
            JSON.stringify({ name: "captions", exports: { "./first.txt": "./files/first.txt" } }),
        );

        project.write("node_modules/captions/files/first.txt", files.captions);
        project.write("data/notes.txt", files.notes);
        project.write(".env", `VITE_REPORT_URL=${files.reportUrl}\n`);

        project.write(
            "src/contents.ts",
            `import captions from "captions/first.txt?raw";
            import captionsPath from "captions/first.txt?url";
            import * as config from "virtual:gtkx-config";
            import notesData from "../data/notes.txt?inline";
            import notes from "../data/notes.txt?raw";
            const { MODE: mode, DEV: isDev, SSR: isSsr, VITE_REPORT_URL: reportUrl } = import.meta.env;
            export const contents = {
                config: { ...config }, captions, captionsPath, notes, notesData, mode, isDev, isSsr, reportUrl,
            };`,
        );

        project.write(
            "src/translated.ts",
            `import { t } from "@gtkx/i18n";
            import { contents } from "./contents.js";
            export const translated = { ...contents, greeting: t("Hello, {{name}}!", { name: "Ada" }) };`,
        );

        project.write(
            "src/worker.ts",
            'import { parentPort } from "node:worker_threads";\nimport { contents } from "./contents.js";\nparentPort?.postMessage(contents);',
        );

        project.write(
            "src/child.ts",
            '#!/usr/bin/env node\nimport { translated } from "./translated.js";\nprocess.send?.({ ...translated, mode: import.meta.env.MODE });',
        );

        project.write(
            "src/replies.ts",
            `import { type ChildProcess, fork } from "node:child_process";
            import { Worker } from "node:worker_threads";
            import { translated } from "./translated.ts";
            export const reply = (source: ChildProcess | Worker) =>
                new Promise<unknown>((resolve, reject) => {
                    source.once("message", resolve);
                    source.once("error", reject);
                    source.once("exit", (code) => reject(new Error("exited with " + String(code))));
                });
            export const replies = async () => {
                const [worker, child] = await Promise.all([
                    reply(new Worker(new URL("./worker.ts", import.meta.url))),
                    reply(fork(new URL("./child.ts", import.meta.url))),
                ]);
                return { app: translated, worker, child };
            };`,
        );

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            import { replies } from "./replies.ts";
            const result = await replies().catch((error: unknown) => ({ error: String(error) }));
            writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify(result));`,
        );

        project.write(
            "tests/replies.test.ts",
            `import { Worker } from "node:worker_threads";
            import { expect, test, vi } from "vitest";
            import { replies, reply } from "../src/replies.ts";
            const workerUrl = new URL("../src/worker.ts", import.meta.url);
            test("gives a worker the variables that a test stubs", async () => {
                vi.stubEnv("VITE_REPORT_URL", "http://localhost");
                vi.stubEnv("DEV", false);
                expect(await reply(new Worker(workerUrl))).toMatchObject({ reportUrl: "http://localhost", isDev: false });
                vi.unstubAllEnvs();
            });
            test("gives a worker with an environment of its own the project's variables", async () => {
                const contents = await reply(new Worker(workerUrl, { env: {} }));
                expect(contents).toMatchObject({ mode: "test", isDev: true, reportUrl: "${files.reportUrl}" });
            });
            test("gives workers and forked children the main thread's modules", async () => {
                const { app, worker, child } = await replies();
                expect(app).toMatchObject(${JSON.stringify(files)});
                expect({ greeting: app.greeting, ...worker }).toEqual(app);
                expect(child).toEqual(app);
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const expectReplies = () => {
            const { app, worker, child } = JSON.parse(readFileSync(readyPath, "utf8")) as Record<string, object>;
            expect(app).toMatchObject({ ...files, greeting });
            expect({ greeting, ...worker }).toEqual(app);
            expect(child).toEqual(app);
        };

        await withSession("dev", project.root, readyPath, () => {
            expectReplies();

            return Promise.resolve();
        });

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

        rmSync(readyPath);
        await invoke(["build", "--cwd", project.root]);
        await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
        expectReplies();
    });

    it("applies future flags without @gtkx/react, in the app and in the children it forks, in development, tests and production", async () => {
        const future = { v3CollectWrappers: true, v3InvalidTextErrors: true, v3LocalSymbols: true };
        using project = createProject({ future });
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "replies.json");
        const addon = join(project.root, "bundled-glib.node");
        const applied = { copy: -42, isCollected: true, isRefused: true };
        const expected = { app: applied, child: applied };

        compileShared(
            addon,
            `extern int napi_create_int32(void *env, int value, void **result);
            int g_get_num_processors(void) { return -42; }
            void *napi_register_module_v1(void *env, void *exports) {
                void *result;
                napi_create_int32(env, g_get_num_processors(), &result);
                return result;
            }`,
        );

        project.write(
            "src/flags.ts",
            `import { ListStore, SimpleAction } from "@gtkx/gi/gio";
            import { uriUnescapeString } from "@gtkx/gi/glib";
            import { setTimeout as sleep } from "node:timers/promises";
            import { setFlagsFromString } from "node:v8";
            import { runInNewContext } from "node:vm";
            setFlagsFromString("--expose-gc");
            const collect = runInNewContext("gc") as () => void;
            const store = ListStore.new(SimpleAction);
            const append = () => {
                const action = SimpleAction.new("open", null);
                store.append(action);
                return new WeakRef(action);
            };
            const isRefused = () => {
                try {
                    uriUnescapeString("caf%E9", null);
                    return false;
                } catch {
                    return true;
                }
            };
            export const readFlags = async () => {
                const action = append();
                for (let round = 0; round < 50 && action.deref(); round++) {
                    await sleep(10);
                    collect();
                }
                const addon = { exports: 0 };
                process.dlopen(addon, ${JSON.stringify(addon)});
                return { copy: addon.exports, isCollected: action.deref() === undefined, isRefused: isRefused() };
            };`,
        );

        project.write("src/child.ts", 'import { readFlags } from "./flags.ts";\nprocess.send?.(await readFlags());');

        project.write(
            "src/replies.ts",
            `import { fork } from "node:child_process";
            import { once } from "node:events";
            import { readFlags } from "./flags.ts";
            export const replies = async () => {
                const [child] = await once(fork(new URL("./child.ts", import.meta.url)), "message");
                return { app: await readFlags(), child };
            };`,
        );

        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            import { replies } from "./replies.ts";
            writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify(await replies()));`,
        );

        project.write(
            "tests/replies.test.ts",
            `import { expect, test } from "vitest";
            import { replies } from "../src/replies.ts";
            test("applies the flags", async () => {
                expect(await replies()).toEqual(${JSON.stringify(expected)});
            });`,
        );

        project.write(
            "vitest.config.mjs",
            `import gtkx from "@gtkx/cli/vitest-plugin";
            export default { plugins: [gtkx()], test: { include: ["tests/*.test.ts"] } };`,
        );

        const result = () => JSON.parse(readFileSync(readyPath, "utf8")) as unknown;

        await withSession("dev", project.root, readyPath, () => {
            expect(result()).toEqual(expected);

            return Promise.resolve();
        });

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

        rmSync(readyPath);
        await invoke(["build", "--cwd", project.root]);
        await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
        expect(result()).toEqual(expected);
    });

    it("restarts for edits to the files that only a forked child or its own child loaded, even once it has exited", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        const label = (text: string) => `export const label: string = ${JSON.stringify(text)};`;
        project.write("data/notes.txt", "notes");
        project.write("src/label.ts", label("label"));

        project.write(
            "src/nested.ts",
            'import notes from "../data/notes.txt?raw";\nprocess.send?.(notes);\nprocess.disconnect();',
        );

        project.write(
            "src/child.ts",
            `import { fork } from "node:child_process";
            import { label } from "./label.js";
            fork(new URL("./nested.ts", import.meta.url)).once("message", (notes) => {
                process.send?.(label + " and " + String(notes));
                process.disconnect();
            });`,
        );

        project.write(
            "src/index.ts",
            `import { fork } from "node:child_process";
            import { writeFileSync } from "node:fs";
            let reply = "no reply";
            fork(new URL("./child.ts", import.meta.url))
                .once("message", (message) => { reply = String(message); })
                .once("exit", () => writeFileSync(${JSON.stringify(readyPath)}, reply));`,
        );

        const reply = () => readFileSync(readyPath, "utf8");

        await withSession("dev", project.root, readyPath, async () => {
            expect(reply()).toBe("label and notes");
            project.write("src/label.ts", label("edited label"));
            await expect.poll(reply).toBe("edited label and notes");
            project.write("data/notes.txt", "edited notes");
            await expect.poll(reply).toBe("edited label and edited notes");
        });
    });

    it("keeps the app running when a worker or forked child loads modules it has just written and removes one", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        const startsPath = join(project.root, "starts.txt");
        const builtPath = join(project.root, "built.txt");
        const contentPath = join(project.root, "content.txt");

        const content = (text: string) => `import { GtkLabel } from "@gtkx/jsx/gtk";
            import { writeFileSync } from "node:fs";
            import { useEffect } from "react";
            import "./build.ts";
            export const Content = () => {
                useEffect(() => writeFileSync(${JSON.stringify(contentPath)}, ${JSON.stringify(text)}), []);
                return <GtkLabel label=${JSON.stringify(text)} />;
            };`;

        project.write(
            "src/builder.ts",
            `import { rmSync, writeFileSync } from "node:fs";
            import { parentPort } from "node:worker_threads";
            const load = async (name: string) => {
                const url = new URL((parentPort ? "./worker-" : "./child-") + name + ".mjs", import.meta.url);
                writeFileSync(url, "export default " + process.pid);
                await import(url.href);
                return url;
            };
            await load("generated");
            rmSync(await load("temporary"));
            parentPort?.postMessage("built");
            process.send?.("built");`,
        );

        project.write(
            "src/build.ts",
            `import { fork } from "node:child_process";
            import { once } from "node:events";
            import { appendFileSync, writeFileSync } from "node:fs";
            import { Worker } from "node:worker_threads";
            appendFileSync(${JSON.stringify(startsPath)}, "started\\n");
            void Promise.all([
                once(new Worker(new URL("./builder.ts", import.meta.url)), "message"),
                once(fork(new URL("./builder.ts", import.meta.url)), "message"),
            ]).then(() => writeFileSync(${JSON.stringify(builtPath)}, "built"));`,
        );

        writeWidgetApp(project, readyPath, content("first"));

        await withSession("dev", project.root, readyPath, async () => {
            await expect.poll(() => existsSync(builtPath)).toBe(true);
            project.write("src/content.tsx", content("second"));
            await expect.poll(() => readFileSync(contentPath, "utf8")).toBe("second");
            expect(readFileSync(startsPath, "utf8")).toBe("started\n");
        });
    });

    it("shows a forked child's window on the test's display and lets the test call it on its bus", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);

        project.write(
            "src/child.ts",
            `import * as Gio from "@gtkx/gi/gio";
            import * as Gtk from "@gtkx/gi/gtk";
            import { keepAlive } from "@gtkx/runtime";
            keepAlive(true);
            const window = new Gtk.Window();
            window.setTitle("Forked child");
            window.present();
            const announce = () => process.send?.("ready");
            Gio.busOwnName(Gio.BusType.SESSION, "org.gtkx.ForkedChild", Gio.BusNameOwnerFlags.NONE, null, announce, null);`,
        );

        project.write(
            "tests/child.test.ts",
            `import * as Gio from "@gtkx/gi/gio";
            import { execFile, fork } from "node:child_process";
            import { once } from "node:events";
            import { promisify } from "node:util";
            import { expect, test } from "vitest";
            type TreeNode = { pid?: number; name: string | null; nodes: TreeNode[]; floating_nodes: TreeNode[] };
            const flatten = (node: TreeNode): TreeNode[] => [node, ...[...node.nodes, ...node.floating_nodes].flatMap(flatten)];
            const windows = async () => {
                const { stdout } = await promisify(execFile)("swaymsg", ["-t", "get_tree", "-r"]);
                return flatten(JSON.parse(stdout)).flatMap(({ pid, name }) => (pid === undefined ? [] : [{ pid, name }]));
            };
            test("shows the forked child's window and reaches its bus name", async () => {
                const child = fork(new URL("../src/child.ts", import.meta.url));
                await once(child, "message");
                await expect.poll(windows, { timeout: 10_000 }).toContainEqual({ pid: child.pid, name: "Forked child" });
                const bus = Gio.busGetSync(Gio.BusType.SESSION, null);
                const reply = bus.callSync("org.gtkx.ForkedChild", "/", "org.freedesktop.DBus.Peer", "Ping", null, null, Gio.DBusCallFlags.NONE, -1, null);
                expect(reply.getTypeString()).toBe("()");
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

    it("refreshes component state and restarts for import and bundled asset changes", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "resources.json");
        const failedPath = join(project.root, "load-failed.txt");

        const icon = (color: string) =>
            `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="${color}"/></svg>`;

        project.write("src/a.txt", "first");
        project.write("src/b.json", "second");
        project.write("src/probe.svg", icon("blue"));
        project.write("src/notes.txt", "notes");
        project.write("src/theme.css", "label { color: red; }");

        project.write(
            "src/data-a.ts",
            `import value from "./a.txt?resource=/org/gtkx/probe/value";
            export { value as path };`,
        );

        project.write("src/data-b.ts", `export { default as path } from "./b.json?resource=/org/gtkx/probe/value";`);

        const component = (label: string, data: string) => `
            import { Display } from "@gtkx/gi/gdk";
            import { resourcesLookupData } from "@gtkx/gi/gio";
            import { IconTheme } from "@gtkx/gi/gtk";
            import { GtkLabel } from "@gtkx/jsx/gtk";
            import { randomUUID } from "node:crypto";
            import { writeFileSync } from "node:fs";
            import { useEffect, useState } from "react";
            import { path } from "./data-${data}.ts";
            import iconName from "./probe.svg?icon=gtkx-resource-probe";
            import notesPath from "./notes.txt?resource";
            import themePath from "./theme.css?resource";
            export function Probe() {
                const [token] = useState(() => randomUUID());
                const label = ${JSON.stringify(label)};
                useEffect(() => {
                    const display = Display.getDefault();
                    if (display === null) throw new Error("No display");
                    const text = (resource) => new TextDecoder().decode(resourcesLookupData(resource, 0).getData());
                    writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({
                        pid: process.pid,
                        token,
                        label,
                        value: text(path),
                        hasIcon: IconTheme.getForDisplay(display).hasIcon(iconName),
                        icon: text("/org/gtkx/example/icons/gtkx-resource-probe.svg"),
                        notes: text(notesPath),
                        theme: text(themePath),
                    }));
                    if (process.env.NODE_ENV === "production") process.exit(0);
                }, [label, token]);
                return <GtkLabel label={label} />;
            }
        `;

        project.write("src/probe.tsx", component("initial", "a"));

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { writeFileSync } from "node:fs";
            const { Probe } = await import("./probe.tsx").catch((cause) => {
                writeFileSync(${JSON.stringify(failedPath)}, String(process.pid));
                throw cause;
            });
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow><Probe /></AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        const observation = () =>
            JSON.parse(readFileSync(readyPath, "utf8")) as {
                pid: number;
                token: string;
                label: string;
                value: string;
                hasIcon: boolean;
                icon: string;
                notes: string;
                theme: string;
            };

        await withSession("dev", project.root, readyPath, async () => {
            const initial = observation();

            expect(initial).toMatchObject({
                label: "initial",
                value: "first",
                hasIcon: true,
                icon: icon("blue"),
                notes: "notes",
                theme: "label { color: red; }",
            });

            project.write("src/probe.tsx", component("refreshed", "a"));
            await expect.poll(() => observation().label).toBe("refreshed");
            expect(observation()).toMatchObject({ pid: initial.pid, token: initial.token, value: "first" });
            project.write("src/probe.tsx", component("replaced", "b"));
            await expect.poll(() => observation().value).toBe("second");
            const replaced = observation();
            expect(replaced.pid).not.toBe(initial.pid);
            expect(replaced.token).not.toBe(initial.token);
            project.write("src/b.json", "updated");
            await expect.poll(() => observation().value).toBe("updated");
            const updated = observation();
            expect(updated.pid).not.toBe(replaced.pid);
            project.write("src/probe.svg", icon("red"));
            await expect.poll(() => observation().icon).toBe(icon("red"));
            expect(observation()).toMatchObject({ hasIcon: true, value: "updated" });
            expect(observation().pid).not.toBe(updated.pid);
            const beforeRemoval = observation();
            rmSync(join(project.root, "src/b.json"));
            await expect.poll(() => existsSync(failedPath)).toBe(true);
            project.write("src/b.json", "recovered");
            await expect.poll(() => observation().value).toBe("recovered");
            expect(observation().pid).not.toBe(beforeRemoval.pid);
        });

        rmSync(readyPath);
        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });

            expect(observation()).toMatchObject({
                label: "replaced",
                value: "recovered",
                hasIcon: true,
                icon: icon("red"),
                notes: "notes",
                theme: "label { color: red; }",
            });
        } finally {
            stopDisplay();
        }
    });

    it("refreshes components through the non-component modules they import", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "probe.json");

        const hook = (label: string, hasExtraState = false) => `
            import { randomUUID } from "node:crypto";
            import { useState } from "react";
            export const useProbe = () => {
                const [token] = useState(() => randomUUID());
                ${hasExtraState ? "useState(0);" : ""}
                return { token, label: ${JSON.stringify(label)} };
            };
        `;

        project.write("src/use-probe.ts", hook("first"));
        project.write("src/suffix.ts", 'export const suffix = "x";');
        project.write("src/format.ts", 'import { suffix } from "./suffix.ts"; export const format = () => suffix;');
        project.write("src/title.ts", 'export const title = "a";');
        project.write("src/greeting.glsl", "hello");

        project.write(
            "src/badge-base.ts",
            'import { Label } from "@gtkx/gi/gtk"; export class BadgeBase extends Label {}',
        );

        const badge = (text: string) => `
            import { registerClass } from "@gtkx/runtime";
            import { BadgeBase } from "./badge-base.ts";
            export const Badge = registerClass(BadgeBase, { typeName: "ProbeBadge" });
            export const badgeText = ${JSON.stringify(text)};
        `;

        project.write("src/badge.ts", badge("one"));

        project.write(
            "src/probe.tsx",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            import { writeFileSync } from "node:fs";
            import { useEffect } from "react";
            import { badgeText } from "./badge.ts";
            import { format } from "./format.ts";
            import greeting from "./greeting.glsl?raw";
            import { title } from "./title.ts";
            import { useProbe } from "./use-probe.ts";
            export function Probe() {
                const { token, label } = useProbe();
                const suffix = format();
                useEffect(() => {
                    writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({ pid: process.pid, token, label, suffix, title, greeting, badgeText }));
                }, [token, label, suffix, greeting]);
                return <GtkLabel label={label + suffix} />;
            }`,
        );

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { Probe } from "./probe.tsx";
            import { title } from "./title.ts";
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow title={title}><Probe /></AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        const observation = () =>
            JSON.parse(readFileSync(readyPath, "utf8")) as {
                pid: number;
                token: string;
                label: string;
                suffix: string;
                title: string;
                greeting: string;
                badgeText: string;
            };

        await withSession("dev", project.root, readyPath, async () => {
            const initial = observation();

            expect(initial).toMatchObject({
                label: "first",
                suffix: "x",
                title: "a",
                greeting: "hello",
                badgeText: "one",
            });

            project.write("src/greeting.glsl", "hello again");
            await expect.poll(() => observation().greeting).toBe("hello again");
            expect(observation()).toMatchObject({ pid: initial.pid, token: initial.token });
            project.write("src/use-probe.ts", hook("second"));
            await expect.poll(() => observation().label).toBe("second");
            expect(observation()).toMatchObject({ pid: initial.pid, token: initial.token });
            project.write("src/suffix.ts", 'export const suffix = "y";');
            await expect.poll(() => observation().suffix).toBe("y");
            expect(observation()).toMatchObject({ pid: initial.pid, token: initial.token, label: "second" });
            project.write("src/use-probe.ts", hook("third", true));
            await expect.poll(() => observation().label).toBe("third");
            const remounted = observation();
            expect(remounted.pid).toBe(initial.pid);
            expect(remounted.token).not.toBe(initial.token);
            project.write("src/title.ts", 'export const title = "b";');
            await expect.poll(() => observation().title).toBe("b");
            const restarted = observation();
            expect(restarted.pid).not.toBe(initial.pid);
            project.write("src/badge.ts", badge("two"));
            await expect.poll(() => observation().badgeText).toBe("two");
            const registered = observation();
            expect(registered.pid).not.toBe(restarted.pid);
            project.write("src/use-probe.ts", hook("fourth", true));
            await expect.poll(() => observation().label).toBe("fourth");
            expect(observation()).toMatchObject({ pid: registered.pid, token: registered.token, badgeText: "two" });
        });
    });

    it("brings the application back without a registration error when Fast Refresh remounts it", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "probe.json");

        const app = (version: number) => `
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { GtkLabel } from "@gtkx/jsx/gtk";
            import { writeFileSync } from "node:fs";
            import { useEffect, useState } from "react";
            function Probe() {
                useEffect(() => {
                    writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({ version: ${String(version)} }));
                }, []);
                return <GtkLabel label="probe" />;
            }
            export function App() {
                ${"useState(0);".repeat(version)}
                return (
                    <AdwApplication applicationId="org.gtkx.example">
                        <AdwApplicationWindow><Probe /></AdwApplicationWindow>
                    </AdwApplication>
                );
            }`;

        project.write("src/app.tsx", app(1));

        project.write(
            "src/index.tsx",
            `import { createRoot } from "@gtkx/react";
            import { App } from "./app.tsx";
            createRoot().render(<App />);`,
        );

        const observation = () => JSON.parse(readFileSync(readyPath, "utf8")) as { version: number };
        const session = startDevSession(project.root);
        await expect.poll(() => observation().version).toBe(1);
        project.write("src/app.tsx", app(2));
        await expect.poll(() => observation().version).toBe(2);
        await session.stop();
        expect(session.output()).not.toContain("Failed to register");
    });

    it("restarts the application when a saved edit replaces the element in a construct-only prop", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "probe.json");

        const app = (name: string) => `
            import * as Gtk from "@gtkx/gi/gtk";
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { GListStore } from "@gtkx/jsx/gio";
            import { GtkLabel, GtkShortcutController } from "@gtkx/jsx/gtk";
            import { writeFileSync } from "node:fs";
            export function App() {
                return (
                    <AdwApplication applicationId="org.gtkx.example">
                        <AdwApplicationWindow>
                            <GtkLabel
                                controllers={
                                    <GtkShortcutController
                                        model={<GListStore key=${JSON.stringify(name)} itemType={Gtk.Shortcut} />}
                                    />
                                }
                                onMap={() => writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({
                                    pid: process.pid,
                                    name: ${JSON.stringify(name)},
                                }))}
                            />
                        </AdwApplicationWindow>
                    </AdwApplication>
                );
            }`;

        project.write("src/app.tsx", app("first"));

        project.write(
            "src/index.tsx",
            `import { createRoot } from "@gtkx/react";
            import { App } from "./app.tsx";
            createRoot().render(<App />);`,
        );

        const observation = () => JSON.parse(readFileSync(readyPath, "utf8")) as { pid: number; name: string };

        await withSession("dev", project.root, readyPath, async () => {
            const initial = observation();
            expect(initial.name).toBe("first");
            project.write("src/app.tsx", app("edited"));
            await expect.poll(() => observation().name).toBe("edited");
            expect(observation().pid).not.toBe(initial.pid);
        });
    });

    it("renders elements from an installed package built against @gtkx/react in development and tests", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "kit.txt");

        project.write(
            "package.json",
            JSON.stringify({ name: "cli-example", version: "1.0.0", type: "module", dependencies: { kit: "*" } }),
        );

        project.write(
            "node_modules/kit/package.json",
            JSON.stringify({
                name: "kit",
                type: "module",
                exports: "./index.js",
                peerDependencies: { "@gtkx/react": "*" },
            }),
        );

        project.write(
            "node_modules/kit/index.js",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            import { jsx } from "react/jsx-runtime";
            export const Badge = (props) => jsx(GtkLabel, props);`,
        );

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { Badge } from "kit";
            import { writeFileSync } from "node:fs";
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow>
                        <Badge label="kit" onMap={(label) => writeFileSync(${JSON.stringify(readyPath)}, label.getLabel())} />
                    </AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        await withSession("dev", project.root, readyPath, async () => {
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("kit");
        });

        project.write(
            "tests/badge.test.tsx",
            `import { render, screen } from "@gtkx/testing";
            import { Badge } from "kit";
            import { expect, test } from "vitest";
            test("renders the kit badge", async () => {
                await render(<Badge label="kit" />);
                expect(await screen.findByText("kit")).toBeTruthy();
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

    it("imports everything that CommonJS packages export, also in workers and forked children, in development and production", async () => {
        using project = createProject();
        const resultPath = join(project.root, "result.json");

        const install = (name: string, source: string) => {
            project.write(`node_modules/${name}/package.json`, JSON.stringify({ name, main: "index.js" }));
            project.write(`node_modules/${name}/index.js`, source);
        };

        install(
            "asn1",
            `for (const name of ["BerReader", "BerWriter"]) {
                module.exports[name] = () => name;
            }`,
        );

        install("server-settings", "module.exports = new (class { get port() { return 8080; } })();");
        install("database", 'module.exports = Promise.resolve("opened");');
        install("logger", 'for (const name of ["level"]) module.exports[name] = process.env.LOG_LEVEL;');

        const workerSource = `import { parentPort } from "node:worker_threads";
            import { imports } from "./imports.ts";
            parentPort?.postMessage(imports);`;

        project.write("src/environment.ts", 'process.env.LOG_LEVEL = "debug";');
        project.write("src/asn1.ts", 'export * from "asn1";\nexport * as all from "asn1";');

        project.write(
            "src/imports.ts",
            `import "./environment.ts";
            import asn1, { BerWriter } from "asn1";
            import * as names from "asn1";
            import database from "database";
            import { level } from "logger";
            import { port } from "server-settings";
            import { all, BerReader } from "./asn1.ts";
            const { BerWriter: Imported } = await import("asn1");
            export const imports = [
                BerWriter(),
                BerReader(),
                [asn1.BerWriter, names.BerWriter, all.BerWriter, Imported].every((value) => value === BerWriter),
                port,
                await database,
                level,
            ];`,
        );

        project.write("src/worker.ts", workerSource);
        project.write("src/child.ts", 'import { imports } from "./imports.ts";\nprocess.send?.(imports);');

        project.write(
            "src/index.ts",
            `import { fork } from "node:child_process";
            import { once } from "node:events";
            import { writeFileSync } from "node:fs";
            import { Worker } from "node:worker_threads";
            import { imports } from "./imports.ts";
            const reply = async (source) => {
                try {
                    const [message] = await Promise.race([once(source, "message"), once(source, "exit")]);
                    return message;
                } catch {
                    return "failed";
                }
            };
            const worker = await reply(new Worker(new URL("./worker.ts", import.meta.url)));
            const child = await reply(fork(new URL("./child.ts", import.meta.url)));
            writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify({ app: imports, worker, child }));`,
        );

        const result = () => JSON.parse(readFileSync(resultPath, "utf8")) as Record<string, unknown>;
        const imports = ["BerWriter", "BerReader", true, 8080, "opened", "debug"];
        const expected = { app: imports, worker: imports, child: imports };

        await withSession("dev", project.root, resultPath, async () => {
            expect(result()).toEqual(expected);
            project.write("src/worker.ts", 'import { Missing } from "asn1";\nconsole.log(Missing);');
            await expect.poll(result).toEqual({ ...expected, worker: "failed" });
        });

        project.write("src/worker.ts", workerSource);
        rmSync(resultPath);
        await invoke(["build", "--cwd", project.root]);
        await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")]);
        expect(result()).toEqual(expected);
    });

    it("loads an installed package that imports the bindings without @gtkx/react once in tests", async () => {
        using project = createProject({ codegen: true });

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                dependencies: { "gio-utils": "*" },
            }),
        );

        project.write(
            "node_modules/gio-utils/package.json",
            JSON.stringify({
                name: "gio-utils",
                type: "module",
                exports: "./index.js",
                peerDependencies: { "@gtkx/runtime": "*" },
            }),
        );

        project.write(
            "node_modules/gio-utils/index.js",
            `import * as Gio from "@gtkx/gi/gio";
            export const rootPath = () => Gio.File.newForPath("/").getPath();`,
        );

        project.write(
            "tests/gio-utils.test.ts",
            `import * as Gtk from "@gtkx/gi/gtk";
            import { rootPath } from "gio-utils";
            import { expect, test } from "vitest";
            test("uses a package that imports the bindings", () => {
                expect(Gtk.getMajorVersion()).toBe(4);
                expect(rootPath()).toBe("/");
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

    it("runs apps of an isolated pnpm workspace that bind different libraries", { timeout: 900_000 }, async () => {
        using workspace = createPnpmWorkspace({
            journal: { applicationId: "org.gtkx.journal", codegen: true },
            editor: { applicationId: "org.gtkx.editor", codegen: true, libraries: ["GtkSource-5"] },
        });

        const strippedEnv = new Set(["DISPLAY", "NODE_ENV", "NODE_PATH"]);

        const childEnv = () =>
            Object.fromEntries(
                Object.entries(process.env).filter(([name]) => !name.startsWith("VITEST") && !strippedEnv.has(name)),
            );

        const appDir = (app: string) => join(workspace.root, "apps", app);
        const readyPath = (app: string) => join(appDir(app), "ready.txt");

        workspace.write(
            "packages/ui/package.json",
            JSON.stringify({
                name: "@studio/ui",
                type: "module",
                exports: { ".": "./index.js", "./source": "./source.js" },
                peerDependencies: { "@gtkx/react": "*" },
            }),
        );

        workspace.write(
            "packages/ui/index.js",
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            import { jsx } from "react/jsx-runtime";
            export const Badge = (props) => jsx(GtkLabel, props);`,
        );

        workspace.write(
            "packages/ui/source.js",
            `import * as GtkSource from "@gtkx/gi/gtksource";
            export const SourceBuffer = GtkSource.Buffer;`,
        );

        workspace.write(
            "packages/ui/index.d.ts",
            `import type { GtkLabelProps } from "@gtkx/jsx/gtk";
            import type { ReactNode } from "react";
            export declare const Badge: (props: GtkLabelProps) => ReactNode;`,
        );

        workspace.linkApp("packages/ui");

        for (const app of ["journal", "editor"]) {
            mkdirSync(join(appDir(app), "node_modules/@studio"), { recursive: true });
            symlinkSync(join(workspace.root, "packages/ui"), join(appDir(app), "node_modules/@studio/ui"), "dir");

            workspace.write(
                `apps/${app}/package.json`,
                JSON.stringify({ name: app, type: "module", dependencies: { "@studio/ui": "workspace:*" } }),
            );

            workspace.write(
                `apps/${app}/tsconfig.json`,
                JSON.stringify({
                    compilerOptions: {
                        module: "NodeNext",
                        jsx: "react-jsx",
                        strict: true,
                        skipLibCheck: true,
                        noEmit: true,
                        types: ["node", "react"],
                    },
                    include: ["src"],
                }),
            );

            workspace.write(
                `apps/${app}/vitest.config.mjs`,
                `import gtkx from "@gtkx/cli/vitest-plugin";
                export default { plugins: [gtkx()], test: { include: ["tests/*.test.tsx"] } };`,
            );
        }

        const writeApp = (app: string, label: string, imports = "") => {
            workspace.write(
                `apps/${app}/src/index.tsx`,
                `${imports}
                import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
                import { createRoot } from "@gtkx/react";
                import { Badge } from "@studio/ui";
                import { renameSync, writeFileSync } from "node:fs";
                createRoot().render(
                    <AdwApplication applicationId="org.gtkx.${app}">
                        <AdwApplicationWindow>
                            <Badge label={${label}} onMap={(badge) => {
                                writeFileSync(${JSON.stringify(`${readyPath(app)}.tmp`)}, badge.getLabel());
                                renameSync(${JSON.stringify(`${readyPath(app)}.tmp`)}, ${JSON.stringify(readyPath(app))});
                                if (process.env.NODE_ENV === "production") process.exit(0);
                            }} />
                        </AdwApplicationWindow>
                    </AdwApplication>
                );`,
            );
        };

        writeApp("journal", '"journal"');

        writeApp(
            "editor",
            'new GtkSource.Buffer().getLanguage() === null ? "editor" : "language"',
            'import * as GtkSource from "@gtkx/gi/gtksource";',
        );

        workspace.write("apps/editor/node_modules/.gtkx/gi/package.json", '{"name":"@gtkx/gi","exports":{}}');
        symlinkSync("../.gtkx/gi", join(appDir("editor"), "node_modules/@gtkx/gi"), "dir");

        const sourceTest = `import * as GtkSource from "@gtkx/gi/gtksource";
            import { render, screen } from "@gtkx/testing";
            import { Badge } from "@studio/ui";
            import { expect, test } from "vitest";
            test("renders the shared badge next to source bindings", async () => {
                await render(<Badge label="shared" />);
                expect(await screen.findByText("shared")).toBeTruthy();
                expect(new GtkSource.Buffer().getLanguage()).toBeNull();
            });`;

        workspace.write("apps/editor/tests/badge.test.tsx", sourceTest);
        workspace.write("apps/journal/tests/badge.test.tsx", sourceTest);

        const run = (app: string, args: string[], timeout = 180_000) =>
            promisify(execFile)(process.execPath, args, {
                cwd: appDir(app),
                env: childEnv(),
                timeout,
                killSignal: "SIGKILL",
            });

        const typecheck = (app: string) =>
            promisify(execFile)(workspace.tsc, ["-p", appDir(app)], { env: childEnv(), timeout: 180_000 });

        const resolveModule = async (directory: string, specifier: string) => {
            const { stdout } = await promisify(execFile)(
                process.execPath,
                ["--input-type=module", "-e", `console.log(import.meta.resolve(${JSON.stringify(specifier)}))`],
                { cwd: directory, env: childEnv(), timeout: 60_000 },
            );

            return realpathSync(fileURLToPath(stdout.trim()));
        };

        await run("editor", [workspace.cli("editor"), "codegen"]);
        await typecheck("editor");
        writeApp("journal", "String(GtkSource.Buffer)", 'import * as GtkSource from "@gtkx/gi/gtksource";');
        await run("journal", [workspace.cli("journal"), "codegen"]);
        await expect(typecheck("journal")).rejects.toThrow();
        await expect(resolveModule(appDir("journal"), "@gtkx/gi/gtksource")).rejects.toThrow();
        await expect(run("journal", [workspace.cli("journal"), "build"])).rejects.toThrow();

        await expect(
            run("journal", [join(appDir("journal"), "node_modules/vitest/vitest.mjs"), "run"]),
        ).rejects.toThrow();

        writeApp("journal", "String(SourceBuffer)", 'import { SourceBuffer } from "@studio/ui/source";');

        workspace.write(
            "apps/journal/tests/source.test.tsx",
            `import { SourceBuffer } from "@studio/ui/source";
            import { expect, test } from "vitest";
            test("loads source bindings through the shared package", () => {
                expect(SourceBuffer).toBeTruthy();
            });`,
        );

        await expect(run("journal", [workspace.cli("journal"), "build"])).rejects.toThrow();

        await expect(
            run("journal", [join(appDir("journal"), "node_modules/vitest/vitest.mjs"), "run", "tests/source.test.tsx"]),
        ).rejects.toThrow();

        const undeclaredSession = spawn(
            process.execPath,
            [workspace.cli("journal"), "dev", "--headless", "--size", "640x480"],
            { cwd: appDir("journal"), env: childEnv() },
        );

        let undeclaredOutput = "";
        undeclaredSession.stdout.on("data", (chunk: Buffer) => (undeclaredOutput += chunk.toString()));
        undeclaredSession.stderr.on("data", (chunk: Buffer) => (undeclaredOutput += chunk.toString()));
        const undeclaredExited = once(undeclaredSession, "exit");

        try {
            await expect
                .poll(() => existsSync(readyPath("journal")) || undeclaredOutput.includes("Waiting for a change"))
                .toBe(true);

            expect(existsSync(readyPath("journal"))).toBe(false);
        } finally {
            undeclaredSession.kill("SIGTERM");
            await undeclaredExited;
        }

        expect(await resolveModule(appDir("journal"), "@gtkx/gi/gtk")).toBe(
            await resolveModule(workspace.root, "@gtkx/gi/gtk"),
        );

        expect(await resolveModule(appDir("editor"), "@gtkx/gi/gtksource")).toBe(
            await resolveModule(workspace.root, "@gtkx/gi/gtksource"),
        );

        writeApp(
            "journal",
            'readFileSync("/proc/self/maps", "utf8").includes("libgtksourceview-5") ? "editor" : "journal"',
            'import { readFileSync } from "node:fs";',
        );

        rmSync(join(appDir("journal"), "tests"), { recursive: true });
        await typecheck("journal");
        await run("journal", [workspace.cli("journal"), "build"]);
        await run("editor", [workspace.cli("editor"), "build"]);
        await run("editor", [join(appDir("editor"), "node_modules/vitest/vitest.mjs"), "run"]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            for (const app of ["journal", "editor"]) {
                await run(app, [join(appDir(app), "dist/bundle.mjs")], 60_000);
            }
        } finally {
            stopDisplay();
        }

        expect(readFileSync(readyPath("journal"), "utf8")).toBe("journal");
        expect(readFileSync(readyPath("editor"), "utf8")).toBe("editor");
        rmSync(readyPath("journal"));
        const regenerated = join(workspace.root, "regenerated.txt");

        workspace.write(
            "apps/journal/src/regenerate.ts",
            `import { execFileSync } from "node:child_process";
            import { existsSync, writeFileSync } from "node:fs";
            if (!existsSync(${JSON.stringify(regenerated)})) {
                execFileSync(process.execPath, [${JSON.stringify(workspace.cli("editor"))}, "codegen"], {
                    cwd: ${JSON.stringify(appDir("editor"))},
                });
                writeFileSync(${JSON.stringify(regenerated)}, "");
            }`,
        );

        workspace.write(
            "apps/editor/gtkx.config.ts",
            `export default ${JSON.stringify({ agents: { reference: false, rules: false }, applicationId: "org.gtkx.editor", codegen: true })};`,
        );

        renameSync(join(appDir("journal"), "src/index.tsx"), join(appDir("journal"), "src/app.tsx"));
        workspace.write("apps/journal/src/index.tsx", 'import "./regenerate.ts";\nimport "./app.tsx";\n');

        await withMcpClient(workspace.root, async (client) => {
            const session = spawn(
                process.execPath,
                [workspace.cli("journal"), "dev", "--headless", "--size", "640x480"],
                { cwd: appDir("journal"), env: childEnv() },
            );

            let output = "";
            session.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
            session.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
            const exited = once(session, "exit");
            const deadline = Date.now() + 120_000;

            try {
                while (!existsSync(readyPath("journal"))) {
                    if (session.exitCode !== null || session.signalCode !== null || Date.now() > deadline) {
                        throw new Error(`gtkx dev did not render the app:\n${output}`);
                    }

                    await setTimeout(200);
                }

                expect(existsSync(regenerated)).toBe(true);
                expect(readFileSync(readyPath("journal"), "utf8")).toBe("journal");

                expect(
                    await queryWidgets(client, { by: "role", value: "label", options: { name: "journal" } }),
                ).toHaveLength(1);
            } finally {
                session.kill("SIGTERM");
                await exited;
            }
        });
    });

    it("replaces edited stylesheets in place, appends edited global styles and refreshes raw imports, keeping state", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "probe.json");

        const theme = (version: number, globalRule: string) => `
            import { css, injectGlobal } from "@gtkx/css";
            injectGlobal\`${globalRule}\`;
            export const accent = css({ color: "rgb(${String(version)}, 0, 0)" });
            export const version = ${String(version)};
        `;

        project.write("src/theme.ts", theme(1, ".cli-global-probe { min-width: 231px; }"));
        project.write("src/sheet.css", ".cli-sheet-probe { min-width: 237px; }");
        project.write("src/snippet.css", ".cli-snippet-probe { min-width: 263px; }");

        project.write(
            "src/probe.tsx",
            `import * as Gtk from "@gtkx/gi/gtk";
            import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
            import { randomUUID } from "node:crypto";
            import { renameSync, writeFileSync } from "node:fs";
            import { useEffect, useRef, useState } from "react";
            import "./sheet.css";
            import sheetSource from "./sheet.css?raw";
            import snippetSource from "./snippet.css?raw";
            import { accent, version } from "./theme.ts";
            const width = (label: Gtk.Label | null) => label?.measure(Gtk.Orientation.HORIZONTAL, -1)[0] ?? 0;
            export function Probe() {
                const [token] = useState(() => randomUUID());
                const global = useRef<Gtk.Label | null>(null);
                const sheet = useRef<Gtk.Label | null>(null);
                const snippet = useRef<Gtk.Label | null>(null);
                useEffect(() => {
                    const timer = setInterval(() => {
                        const observed = {
                            pid: process.pid,
                            token,
                            version,
                            global: width(global.current),
                            sheet: width(sheet.current),
                            snippet: width(snippet.current),
                            sheetSource,
                            snippetSource,
                        };
                        writeFileSync(${JSON.stringify(readyPath)} + ".tmp", JSON.stringify(observed));
                        renameSync(${JSON.stringify(readyPath)} + ".tmp", ${JSON.stringify(readyPath)});
                    }, 100);
                    return () => clearInterval(timer);
                }, [token]);
                return (
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <GtkLabel ref={global} label="Global" cssClasses={["cli-global-probe", accent]} />
                        <GtkLabel ref={sheet} label="Sheet" cssClasses={["cli-sheet-probe"]} />
                        <GtkLabel ref={snippet} label="Snippet" cssClasses={["cli-snippet-probe"]} />
                    </GtkBox>
                );
            }`,
        );

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { Probe } from "./probe.tsx";
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow><Probe /></AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        const observation = () =>
            JSON.parse(readFileSync(readyPath, "utf8")) as {
                pid: number;
                token: string;
                version: number;
                global: number;
                sheet: number;
                snippet: number;
                sheetSource: string;
                snippetSource: string;
            };

        await withSession("dev", project.root, readyPath, async () => {
            await expect.poll(observation).toMatchObject({ global: 231, sheet: 237 });
            expect(observation().snippet).toBeLessThan(263);
            const { pid, token } = observation();
            project.write("src/theme.ts", theme(2, ".cli-global-probe { min-width: 241px; }"));
            await expect.poll(() => observation().global).toBe(241);
            expect(observation()).toMatchObject({ pid, token, version: 2 });
            project.write("src/theme.ts", theme(3, ".cli-other-probe { min-width: 241px; }"));
            await expect.poll(() => observation().version).toBe(3);
            expect(observation()).toMatchObject({ pid, token, global: 241 });
            project.write("src/sheet.css", ".cli-sheet-probe { min-width: 251px; }");
            await expect.poll(() => observation().sheet).toBe(251);
            await expect.poll(() => observation().sheetSource).toBe(".cli-sheet-probe { min-width: 251px; }");
            expect(observation()).toMatchObject({ pid, token });
            project.write("src/snippet.css", ".cli-snippet-probe { min-width: 271px; }");
            await expect.poll(() => observation().snippetSource).toBe(".cli-snippet-probe { min-width: 271px; }");
            expect(observation()).toMatchObject({ pid, token });
            expect(observation().snippet).toBeLessThan(263);
            project.write("src/sheet.css", ".cli-other-probe { min-width: 251px; }");
            await expect.poll(() => observation().sheet).toBeLessThan(237);
            expect(observation()).toMatchObject({ pid, token, version: 3 });
        });
    });

    it("applies every save of a stylesheet after one that fails to load, and reports the line of a rejected declaration once", async () => {
        using project = createProject();

        const probe = writeSheetApp(
            project,
            'import "./sheet.css"; import "./note.css"; import look from "./look.scss?raw"; console.log(look);',
        );

        project.write("src/look.scss", "$accent: red;");

        const writeBase = (height: number, end = "}") => {
            project.write("src/base.css", `.cli-sheet { min-height: ${String(height)}px; ${end}`);
        };

        const writeSheet = (width: number, end = "}") => {
            project.write("src/sheet.css", `@import "./base.css";\n.cli-sheet { min-width: ${String(width)}px; ${end}`);
        };

        writeBase(47);
        writeSheet(231, "");

        project.write(
            "src/note.css",
            `@import "./base.css";
            .cli-note {
                & label { color: red; }
                gtkx-unknown: 1px;
            }`,
        );

        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("Waiting for a change");
        writeSheet(233);
        await expect.poll(probe).toMatchObject({ width: 233, height: 47 });
        const { pid } = probe();
        writeBase(53);
        await expect.poll(probe).toMatchObject({ width: 233, height: 53 });
        writeSheet(237);
        await expect.poll(probe).toMatchObject({ width: 237, height: 53 });
        const failures = () => session.output().match(/Hot reload failed: .*/g);
        writeSheet(239, "");
        await expect.poll(failures).toEqual([expect.stringContaining(`${join(project.root, "src/sheet.css")}:2:1`)]);
        writeSheet(241);
        await expect.poll(probe).toMatchObject({ width: 241, height: 53 });
        writeBase(59, "");
        await expect.poll(failures).toHaveLength(2);
        writeSheet(243);
        await expect.poll(failures).toHaveLength(3);
        writeBase(61);
        await expect.poll(probe).toEqual({ pid, width: 241, height: 61 });
        await session.stop();
        expect(session.output()).toContain("$accent: red;");

        expect(
            session
                .output()
                .split("\n")
                .filter((line) => line.includes("gtkx-unknown")),
        ).toEqual([expect.stringContaining(`${join(project.root, "src/note.css")}:4:17: `)]);
    });

    it("restarts for an @import added to a stylesheet, whose own rules win, also when its file comes later", async () => {
        using project = createProject();
        const probe = writeSheetApp(project, 'import "./sheet.css";');
        const rule = ".cli-sheet { min-width: 241px; }";
        project.write("src/sheet.css", rule);
        project.write("src/extra.css", ".cli-sheet { min-width: 251px; min-height: 47px; }");
        const session = startDevSession(project.root);
        await expect.poll(probe).toMatchObject({ width: 241 });
        await expect.poll(session.output).toContain("HMR enabled");
        project.write("src/sheet.css", `@import "./extra.css";\n${rule}`);
        await expect.poll(probe).toMatchObject({ width: 241, height: 47 });
        await expect.poll(() => session.output().match(/HMR enabled/g)).toHaveLength(2);
        project.write("src/sheet.css", `@import "./extra.css";\n@import "./later.css";\n${rule}`);
        await expect.poll(session.output).toContain("Waiting for a change");
        project.write("src/later.css", ".cli-sheet { min-height: 53px; }");
        await expect.poll(probe).toMatchObject({ width: 241, height: 53 });
        await session.stop();
    });

    it("connects React DevTools only under gtkx dev --devtools, whichever side starts first, until the app quits", async () => {
        using project = createProject({ codegen: true });
        await using frontend = await startDevToolsFrontend();
        vi.stubEnv("REACT_DEVTOOLS_PORT", String(frontend.port));
        const readyPath = join(project.root, "ready.txt");
        const quitPath = join(project.root, "quit");
        const resourcesPath = join(project.root, "resources.json");

        const probe = (name: string) => `
            import { GtkLabel } from "@gtkx/jsx/gtk";
            import { quit } from "@gtkx/react";
            import { existsSync, writeFileSync } from "node:fs";
            import { useEffect } from "react";
            function ${name}() {
                return <GtkLabel label="${name}" />;
            }
            export function Probe() {
                useEffect(() => {
                    writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));
                    if (process.env.NODE_ENV === "production") process.exit(0);
                    const timer = setInterval(() => {
                        if (!existsSync(${JSON.stringify(quitPath)})) return;
                        process.once("exit", () => {
                            const resources = JSON.stringify(process.getActiveResourcesInfo());
                            writeFileSync(${JSON.stringify(resourcesPath)}, resources);
                        });
                        quit();
                    }, 50);
                    return () => clearInterval(timer);
                }, []);
                return <${name} />;
            }`;

        const naming = (name: string): unknown => expect.arrayContaining([expect.stringContaining(name)]);

        const isRunning = (pid: number) => {
            try {
                process.kill(pid, 0);

                return true;
            } catch {
                return false;
            }
        };

        project.write("src/probe.tsx", probe("Greeting"));

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { Probe } from "./probe.tsx";
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow><Probe /></AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        frontend.open();
        await withSession("dev", project.root, readyPath, async () => {});
        expect(frontend.attempts()).toBe(0);
        rmSync(readyPath);
        frontend.close();

        await withSession({ name: "dev", args: ["--devtools"] }, project.root, readyPath, async () => {
            const firstPid = readFileSync(readyPath, "utf8");
            await expect.poll(() => frontend.attempts()).toBeGreaterThan(0);
            frontend.open();
            await expect.poll(() => frontend.connections).toEqual([naming("Greeting")]);
            expect(frontend.connections[0]).not.toContain("Element");
            const beforeReopen = frontend.attempts();
            frontend.close();
            await expect.poll(() => frontend.attempts()).toBeGreaterThan(beforeReopen);
            frontend.open();
            await expect.poll(() => frontend.connections).toEqual([naming("Greeting"), naming("Greeting")]);
            project.write("src/probe.tsx", probe("Farewell"));
            await expect.poll(() => frontend.connections).toEqual([naming("Greeting"), naming("Farewell")]);
            const configPath = join(project.root, "gtkx.config.ts");
            project.write("gtkx.config.ts", `${readFileSync(configPath, "utf8")}\n`);

            await expect
                .poll(() => frontend.connections)
                .toEqual([naming("Greeting"), naming("Farewell"), naming("Farewell")]);

            await expect.poll(() => readFileSync(readyPath, "utf8")).not.toBe(firstPid);
            const beforeQuit = frontend.attempts();
            frontend.close();
            await expect.poll(() => frontend.attempts()).toBeGreaterThan(beforeQuit);
            project.write("quit", "");
            await expect.poll(() => isRunning(Number(readFileSync(readyPath, "utf8")))).toBe(false);
            expect(JSON.parse(readFileSync(resourcesPath, "utf8"))).not.toContain("Timeout");
        });

        rmSync(readyPath);
        rmSync(quitPath);
        frontend.open();
        const attemptsAfterDev = frontend.attempts();
        await invoke(["build", "--cwd", project.root]);
        const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

        try {
            await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")], { timeout: 30_000 });
            expect(existsSync(readyPath)).toBe(true);
            expect(frontend.attempts()).toBe(attemptsAfterDev);
        } finally {
            stopDisplay();
        }
    });

    it("outlines and picks widgets for React DevTools under gtkx dev --devtools", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        await using frontend = await startDevToolsFrontend();
        vi.stubEnv("REACT_DEVTOOLS_PORT", String(frontend.port));
        frontend.open();
        const statusPath = join(project.root, "status.json");
        const pressPath = join(project.root, "press");
        const unmountPath = join(project.root, "unmount");
        const openPath = join(project.root, "open");
        const highlightClass = "gtkx-devtools-highlight";

        project.write(
            "src/probe.tsx",
            `import * as Gdk from "@gtkx/gi/gdk";
            import * as Graphene from "@gtkx/gi/graphene";
            import * as Gsk from "@gtkx/gi/gsk";
            import * as Gtk from "@gtkx/gi/gtk";
            import {
                GtkBox,
                GtkButton,
                GtkMenuButton,
                GtkNotebook,
                GtkNotebookPage,
                GtkPopover,
                GtkStack,
                GtkStackPage,
                GtkTextBuffer,
                GtkTextChildAnchor,
                GtkTextView,
            } from "@gtkx/jsx/gtk";
            import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
            import { useEffect, useState } from "react";
            const buttons = new Map();
            const boxes = new Map();
            const windows = new Map();
            const clicks = { First: 0, Second: 0, Limited: 0, Popped: 0 };
            const captureGestures = (widget) => {
                const controllers = widget.observeControllers();
                const gestures = [];
                for (let position = 0; position < controllers.getNItems(); position += 1) {
                    const controller = controllers.getItem(position);
                    if (controller instanceof Gtk.GestureClick && controller.getPropagationPhase() === Gtk.PropagationPhase.CAPTURE) {
                        gestures.push(controller);
                    }
                }
                return gestures;
            };
            const isEventLimit = (widget) => widget instanceof Gtk.Native || widget.getLimitEvents();
            const findEventLimit = (widget) => (isEventLimit(widget) ? widget : findEventLimit(widget.getParent()));
            const press = (button) => {
                const path = [];
                for (let widget = button; widget !== null; widget = widget.getParent()) path.unshift(widget);
                let isClaimed = false;
                for (const owner of path.filter((widget) => findEventLimit(widget) === findEventLimit(button))) {
                    const [, bounds] = button.computeBounds(owner);
                    for (const gesture of captureGestures(owner)) {
                        gesture.setState = (state) => {
                            isClaimed ||= state === Gtk.EventSequenceState.CLAIMED;
                            return true;
                        };
                        gesture.emit("pressed", 1, bounds.getX() + bounds.getWidth() / 2, bounds.getY() + bounds.getHeight() / 2);
                        delete gesture.setState;
                    }
                    if (isClaimed) return;
                }
                button.emit("clicked");
            };
            const topEdgePixel = (widget) => {
                const snapshot = new Gtk.Snapshot();
                new Gtk.WidgetPaintable({ widget }).snapshot(snapshot, widget.getWidth(), widget.getHeight());
                const node = snapshot.toNode();
                if (node === null) return null;
                const renderer = new Gsk.CairoRenderer();
                renderer.realizeForDisplay(widget.getDisplay());
                const area = Graphene.Rect.alloc().init(Math.floor(widget.getWidth() / 2), 0, 1, 1);
                const texture = renderer.renderTexture(node, area);
                renderer.unrealize();
                const downloader = Gdk.TextureDownloader.new(texture);
                downloader.setFormat(Gdk.MemoryFormat.R8G8B8A8);
                return [...(downloader.downloadBytes()[0].getData() ?? []).slice(0, 4)];
            };
            const buttonProps = (label) => ({
                label,
                ref: (button) => {
                    if (button !== null) buttons.set(label, button);
                },
                onClicked: () => {
                    clicks[label] += 1;
                },
            });
            function First() {
                return <GtkButton {...buttonProps("First")} />;
            }
            function Second() {
                return <GtkButton {...buttonProps("Second")} style={{ outline: "none" }} />;
            }
            function Limited() {
                return <GtkBox limitEvents><GtkButton {...buttonProps("Limited")} /></GtkBox>;
            }
            function PageContent({ label }) {
                return (
                    <GtkBox ref={(box) => { if (box !== null) boxes.set(label, box); }}>
                        <GtkButton {...buttonProps(label)} />
                    </GtkBox>
                );
            }
            function Pages() {
                return (
                    <>
                        <GtkStackPage name="a"><PageContent label="PageA" /></GtkStackPage>
                        <GtkStackPage name="b"><PageContent label="PageB" /></GtkStackPage>
                    </>
                );
            }
            function Tabbed() {
                return (
                    <GtkNotebookPage tab={<GtkBox ref={(box) => { if (box !== null) boxes.set("Tab", box); }} />}>
                        <PageContent label="Tabbed" />
                    </GtkNotebookPage>
                );
            }
            function Buffered() {
                return (
                    <GtkTextBuffer>
                        Start
                        <GtkTextChildAnchor><GtkButton {...buttonProps("Anchored")} /></GtkTextChildAnchor>
                    </GtkTextBuffer>
                );
            }
            function Popped({ isOpen }) {
                return (
                    <GtkMenuButton label="Menu" active={isOpen}>
                        <GtkPopover autohide={false}><GtkButton {...buttonProps("Popped")} /></GtkPopover>
                    </GtkMenuButton>
                );
            }
            export function Probe() {
                const [hasSecond, setHasSecond] = useState(true);
                const [isPopoverOpen, setPopoverOpen] = useState(false);
                useEffect(() => {
                    const timer = setInterval(() => {
                        if (existsSync(${JSON.stringify(pressPath)})) {
                            press(buttons.get(readFileSync(${JSON.stringify(pressPath)}, "utf8")));
                            rmSync(${JSON.stringify(pressPath)});
                        }
                        if (existsSync(${JSON.stringify(unmountPath)})) setHasSecond(false);
                        if (existsSync(${JSON.stringify(openPath)})) setPopoverOpen(true);
                        writeFileSync(${JSON.stringify(statusPath)} + ".tmp", JSON.stringify({
                            captures: captureGestures(buttons.get("First").getRoot()).length,
                            clicks,
                            classes: Object.fromEntries([...buttons].map(([label, button]) => [label, button.getCssClasses()])),
                            edge: buttons.get("Second").getMapped() ? topEdgePixel(buttons.get("Second")) : null,
                            isPopoverOpen: buttons.get("Popped").getMapped(),
                            boxes: Object.fromEntries([...boxes].map(([label, box]) => [label, box.getCssClasses()])),
                            windows: Object.fromEntries([...windows].map(([label, window]) => [label, window.getCssClasses()])),
                        }));
                        renameSync(${JSON.stringify(statusPath)} + ".tmp", ${JSON.stringify(statusPath)});
                    }, 50);
                    return () => clearInterval(timer);
                }, []);
                return <GtkBox><First />{hasSecond ? <Second /> : null}<Limited /><Popped isOpen={isPopoverOpen} /><GtkStack><Pages /></GtkStack><GtkNotebook><Tabbed /></GtkNotebook><GtkTextView buffer={<Buffered />} /></GtkBox>;
            }
            const windowRef = (label) => (window) => {
                if (window !== null) windows.set(label, window);
            };
            export function Root() {
                return (
                    <AdwApplication applicationId="org.gtkx.example">
                        <AdwApplicationWindow ref={windowRef("Main")}><Probe /></AdwApplicationWindow>
                        <AdwApplicationWindow ref={windowRef("Spare")}>
                            <GtkBox ref={(box) => { if (box !== null) boxes.set("Spare", box); }} />
                        </AdwApplicationWindow>
                    </AdwApplication>
                );
            }`,
        );

        project.write(
            "src/index.tsx",
            `import { createRoot } from "@gtkx/react";
            import { Root } from "./probe.tsx";
            createRoot().render(<Root />);`,
        );

        const press = (label: string) => {
            project.write("press.tmp", label);
            renameSync(`${pressPath}.tmp`, pressPath);
        };

        const status = () =>
            JSON.parse(readFileSync(statusPath, "utf8")) as {
                captures: number;
                clicks: Record<string, number>;
                classes: Record<string, string[]>;
                edge: number[] | null;
                isPopoverOpen: boolean;
                boxes: Record<string, string[]>;
                windows: Record<string, string[]>;
            };

        const highlight = (id: number) => {
            frontend.send("highlightHostInstance", {
                id,
                rendererID: frontend.rendererID(),
                displayName: null,
                hideAfterTimeout: false,
                openBuiltinElementsPanel: false,
                scrollIntoView: false,
            });
        };

        const outlineColor = [224, 27, 196, 255];

        const outlined: Record<string, unknown> = {
            First: expect.not.arrayContaining([highlightClass]),
            Second: expect.arrayContaining([highlightClass]),
            Limited: expect.not.arrayContaining([highlightClass]),
            Popped: expect.not.arrayContaining([highlightClass]),
            PageA: expect.not.arrayContaining([highlightClass]),
            PageB: expect.not.arrayContaining([highlightClass]),
            Tabbed: expect.not.arrayContaining([highlightClass]),
            Anchored: expect.not.arrayContaining([highlightClass]),
        };

        const plain: Record<string, unknown> = {
            First: expect.not.arrayContaining([highlightClass]),
            Second: expect.not.arrayContaining([highlightClass]),
            Limited: expect.not.arrayContaining([highlightClass]),
            Popped: expect.not.arrayContaining([highlightClass]),
            PageA: expect.not.arrayContaining([highlightClass]),
            PageB: expect.not.arrayContaining([highlightClass]),
            Tabbed: expect.not.arrayContaining([highlightClass]),
            Anchored: expect.not.arrayContaining([highlightClass]),
        };

        const outlinedWidgets = (): string[] => {
            const { boxes, classes, windows } = status();

            const outlinedIn = (widgets: Record<string, string[]>, kind: string): string[] =>
                Object.entries(widgets)
                    .filter(([, names]) => names.includes(highlightClass))
                    .map(([label]) => `${label} ${kind}`);

            return [
                ...outlinedIn(boxes, "box"),
                ...outlinedIn(classes, "button"),
                ...outlinedIn(windows, "window"),
            ].toSorted((a, b) => a.localeCompare(b));
        };

        const pick = async (label: string) => {
            const picks = frontend.payloads("stopInspectingHost").length;
            frontend.send("startInspectingHost", false);
            await expect.poll(() => status().captures).toBeGreaterThan(0);
            press(label);
            await expect.poll(() => frontend.payloads("stopInspectingHost")).toHaveLength(picks + 1);
            await expect.poll(() => status().captures).toBe(0);
            expect(frontend.payloads("selectElement")).toHaveLength(picks + 1);

            frontend.send("getOwnersList", {
                id: frontend.payloads("selectElement").at(-1),
                rendererID: frontend.rendererID(),
            });

            await expect.poll(() => frontend.payloads("ownersList")).toHaveLength(picks + 1);

            const [{ owners }] = frontend.payloads("ownersList").slice(-1) as [
                { owners: { id: number; displayName: string }[] },
            ];

            expect(owners.at(-1)?.displayName).toBe("GtkButton");

            return owners;
        };

        const ownerID = (owners: { id: number; displayName: string }[], label: string): number =>
            owners.find(({ displayName }) => displayName.includes(label))?.id ?? -1;

        await withSession({ name: "dev", args: ["--devtools"] }, project.root, statusPath, async () => {
            await expect
                .poll(() => frontend.connections)
                .toEqual([expect.arrayContaining([expect.stringContaining("Second")])]);

            const owners = await pick("Second");
            expect(owners.map(({ displayName }) => displayName).join(" ")).toContain("Second");
            expect(owners.map(({ displayName }) => displayName).join(" ")).not.toContain("First");
            expect(frontend.payloads("stopInspectingHost")).toEqual([true]);
            expect(status().clicks).toEqual({ First: 0, Second: 0, Limited: 0, Popped: 0 });
            const limited = await pick("Limited");
            expect(limited.map(({ displayName }) => displayName).join(" ")).toContain("Limited");
            expect(status().clicks).toEqual({ First: 0, Second: 0, Limited: 0, Popped: 0 });
            project.write("open", "");
            await expect.poll(() => status().isPopoverOpen).toBe(true);
            const popped = await pick("Popped");
            expect(popped.map(({ displayName }) => displayName).join(" ")).toContain("Popped");
            expect(status().clicks).toEqual({ First: 0, Second: 0, Limited: 0, Popped: 0 });
            press("Popped");
            await expect.poll(() => status().clicks).toEqual({ First: 0, Second: 0, Limited: 0, Popped: 1 });
            const paged = await pick("PageA");
            highlight(ownerID(paged, "Pages"));
            await expect.poll(outlinedWidgets).toEqual(["PageA box", "PageB box"]);
            frontend.send("clearHostInstanceHighlight");
            await expect.poll(outlinedWidgets).toEqual([]);
            highlight(ownerID(paged, "PageContent"));
            await expect.poll(outlinedWidgets).toEqual(["PageA box"]);
            frontend.send("clearHostInstanceHighlight");
            await expect.poll(outlinedWidgets).toEqual([]);
            highlight(ownerID(paged, "Root"));
            await expect.poll(outlinedWidgets).toEqual(["Main window", "Spare window"]);
            frontend.send("clearHostInstanceHighlight");
            await expect.poll(outlinedWidgets).toEqual([]);
            const tabbed = await pick("Tabbed");
            highlight(ownerID(tabbed, "Tabbed"));
            await expect.poll(outlinedWidgets).toEqual(["Tab box", "Tabbed box"]);
            frontend.send("clearHostInstanceHighlight");
            await expect.poll(outlinedWidgets).toEqual([]);
            const anchored = await pick("Anchored");
            highlight(ownerID(anchored, "Buffered"));
            await expect.poll(outlinedWidgets).toEqual(["Anchored button"]);
            frontend.send("clearHostInstanceHighlight");
            await expect.poll(outlinedWidgets).toEqual([]);
            highlight(ownerID(owners, "Second"));
            await expect.poll(() => status().classes).toEqual(outlined);
            await expect.poll(() => status().edge).toEqual(outlineColor);
            frontend.send("clearHostInstanceHighlight");
            await expect.poll(() => status().classes).toEqual(plain);

            await expect
                .poll(() => status().edge)
                .toSatisfy((edge: number[] | null) => edge !== null && !isDeepStrictEqual(edge, outlineColor));

            press("Second");
            await expect.poll(() => status().clicks).toEqual({ First: 0, Second: 1, Limited: 0, Popped: 1 });
            highlight(ownerID(owners, "Second"));
            await expect.poll(() => status().classes).toEqual(outlined);
            frontend.close();
            await expect.poll(() => status().classes).toEqual(plain);
            frontend.open();
            await expect.poll(() => frontend.connections).toHaveLength(2);
            const reconnected = await pick("Second");
            highlight(ownerID(reconnected, "Second"));
            await expect.poll(() => status().classes).toEqual(outlined);
            project.write("unmount", "");
            await expect.poll(() => status().classes).toEqual(plain);
        });
    });

    it("gives React DevTools the source lines of elements and hooks", async () => {
        using project = createProject();
        await using frontend = await startDevToolsFrontend();
        vi.stubEnv("REACT_DEVTOOLS_PORT", String(frontend.port));
        frontend.open();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            [
                `import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";`,
                `import { useState } from "react";`,
                `const Counter = () => {`,
                `    const [count, setCount] = useState(0);`,
                `    return <GtkButton label={String(count)} onClicked={() => setCount(count + 1)} />;`,
                `};`,
                `export const Content = () => (`,
                `    <GtkBox>`,
                `        <Counter />`,
                `    </GtkBox>`,
                `);`,
            ].join("\n"),
        );

        await withSession({ name: "dev", args: ["--devtools"] }, project.root, readyPath, async () => {
            await expect.poll(() => frontend.elementID("Counter")).toBeDefined();

            frontend.send("inspectElement", {
                forceFullData: true,
                id: frontend.elementID("Counter"),
                path: null,
                rendererID: frontend.rendererID(),
                requestID: 1,
            });

            await expect.poll(() => frontend.payloads("inspectedElement")).toHaveLength(1);

            const [{ value }] = frontend.payloads("inspectedElement") as [
                {
                    value: {
                        stack: [name: string, file: string, line: number][];
                        hooks: { data: { hookSource: { fileName: string; lineNumber: number } }[] };
                    };
                },
            ];

            const file: unknown = expect.stringMatching(/\/src\/content\.tsx$/);
            expect(value.stack[0]?.slice(1, 3)).toEqual([file, 9]);
            expect(value.hooks.data[0]?.hookSource).toMatchObject({ fileName: file, lineNumber: 4 });
        });
    });

    it("outlines the widgets of the components that render while React DevTools highlights updates", async () => {
        using project = createProject();
        await using frontend = await startDevToolsFrontend();
        vi.stubEnv("REACT_DEVTOOLS_PORT", String(frontend.port));
        frontend.open();
        const readyPath = join(project.root, "ready.txt");
        const outlinesPath = join(project.root, "outlines.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";
            import { appendFileSync } from "node:fs";
            import { useState } from "react";
            const observe = (name) => (button) => {
                button?.connect("notify::css-classes", () => {
                    const isOutlined = button.getCssClasses().some((cssClass) => cssClass.startsWith("gtkx-devtools"));
                    appendFileSync(${JSON.stringify(outlinesPath)}, name + (isOutlined ? " outlined" : " plain") + "\\n");
                });
            };
            const observeFirst = observe("First");
            const observeSecond = observe("Second");
            const First = () => {
                const [label] = useState("first");
                return <GtkButton label={label} ref={observeFirst} />;
            };
            const Second = () => {
                const [label] = useState("second");
                return <GtkButton label={label} ref={observeSecond} />;
            };
            export const Content = () => <GtkBox><First /><Second /></GtkBox>;`,
        );

        const outlines = (name: string): string[] =>
            existsSync(outlinesPath)
                ? readFileSync(outlinesPath, "utf8")
                      .split("\n")
                      .filter((line) => line.startsWith(name))
                      .map((line) => line.slice(name.length + 1))
                : [];

        const render = (name: string, label: string) => {
            frontend.send("overrideValueAtPath", {
                type: "hooks",
                id: frontend.elementID(name),
                hookID: 0,
                path: [],
                value: label,
                rendererID: frontend.rendererID(),
            });
        };

        await withSession({ name: "dev", args: ["--devtools"] }, project.root, readyPath, async () => {
            await expect.poll(() => frontend.elementID("Second")).toBeDefined();

            frontend.send("highlightHostInstance", {
                id: frontend.elementID("First"),
                rendererID: frontend.rendererID(),
                displayName: null,
                hideAfterTimeout: false,
                openBuiltinElementsPanel: false,
                scrollIntoView: false,
            });

            await expect.poll(() => outlines("First")).toEqual(["outlined"]);
            frontend.send("setTraceUpdatesEnabled", true);
            render("Second", "rendered");
            await expect.poll(() => outlines("Second").at(0)).toBe("outlined");
            await expect.poll(() => outlines("Second").at(-1)).toBe("plain");
            expect(outlines("First")).toEqual(["outlined"]);
        });
    });
});
