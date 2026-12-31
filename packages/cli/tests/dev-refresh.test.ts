import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startDevSession, withSession } from "./invoke.js";
import { createProject, linkWorkspaceBindings } from "./project.js";

type Project = ReturnType<typeof createProject>;
type Probe = { value: unknown; token: string };
type Probes = { pid: number } & Record<string, Probe | undefined>;

const themeContext = `
    import { createContext } from "react";
    export const ThemeContext = createContext<string | null>(null);`;

const label = (name: string, value: string, imports = "", hooks = "") => `
    import { GtkLabel } from "@gtkx/jsx/gtk";
    import { useProbe } from "./probe.ts";
    ${imports}
    export const ${name} = () => {
        ${hooks}
        useProbe(${JSON.stringify(name)}, ${value});
        return <GtkLabel label=${JSON.stringify(name)} />;
    };`;

const themed = (name: string, value: string, source: string) =>
    label(
        name,
        value,
        `import { use } from "react"; import { ThemeContext } from ${JSON.stringify(source)};`,
        `if (use(ThemeContext) === null) throw new Error("No ThemeContext provider");`,
    );

const writeProbedApp = (project: Project, imports: string, content: string) => {
    linkWorkspaceBindings(project.root);
    const probesPath = join(project.root, "probes.json");

    project.write(
        "src/probe.ts",
        `import { randomUUID } from "node:crypto";
        import { existsSync, renameSync, writeFileSync } from "node:fs";
        import { join } from "node:path";
        import { useEffect, useState } from "react";
        const path = ${JSON.stringify(probesPath)};
        const probes = { pid: process.pid };
        export const useProbe = (name, value) => {
            const [token] = useState(() => randomUUID());
            useEffect(() => {
                probes[name] = { value, token };
                writeFileSync(path + ".tmp", JSON.stringify(probes));
                renameSync(path + ".tmp", path);
            });
        };
        export const useFlag = (name) => {
            const [isSet, setIsSet] = useState(false);
            useEffect(() => {
                const timer = setInterval(() => setIsSet(existsSync(join(${JSON.stringify(project.root)}, name))), 50);
                return () => clearInterval(timer);
            }, [name]);
            return isSet;
        };`,
    );

    project.write(
        "src/index.tsx",
        `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
        import { GtkBox } from "@gtkx/jsx/gtk";
        import { createRoot } from "@gtkx/react";
        ${imports}
        createRoot().render(
            <AdwApplication applicationId="org.gtkx.example">
                <AdwApplicationWindow><GtkBox>${content}</GtkBox></AdwApplicationWindow>
            </AdwApplication>
        );`,
    );

    const probes = () => JSON.parse(readFileSync(probesPath, "utf8")) as Probes;

    return {
        path: probesPath,
        probes,
        value: (name: string) => () => probes()[name]?.value,
        run: (verify: () => Promise<void>) => withSession("dev", project.root, probesPath, verify),
    };
};

const openLoadingPage = async (project: Project, page: string) => {
    const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");
    const loadingPath = join(project.root, "loading");

    project.write(
        "gtkx.config.ts",
        `import { existsSync, writeFileSync } from "node:fs";
        import { setTimeout } from "node:timers/promises";
        const transform = async (code, id) => {
            if (!id.endsWith("/page.tsx")) return;
            writeFileSync(${JSON.stringify(loadingPath)}, "");
            while (!existsSync(${JSON.stringify(join(project.root, "loaded"))})) await setTimeout(20);
        };
        export default {
            applicationId: "org.gtkx.example",
            codegen: false,
            vite: { plugins: [{ name: "gate", transform }] },
        };`,
    );

    project.write("src/page.tsx", page);

    project.write(
        "src/home.tsx",
        `import { Component, lazy, Suspense } from "react";
        import { useFlag, useProbe } from "./probe.ts";
        const Page = lazy(async () => ({ default: (await import("./page.tsx")).Page }));
        const Failure = () => { useProbe("Failure", true); return null; };
        class Boundary extends Component {
            state = { hasFailed: false };
            static getDerivedStateFromError = () => ({ hasFailed: true });
            render() { return this.state.hasFailed ? <Failure /> : this.props.children; }
        }
        export const Home = () => {
            const isOpen = useFlag("open");
            useProbe("Home", isOpen);
            return isOpen ? <Boundary><Suspense><Page /></Suspense></Boundary> : null;
        };`,
    );

    const session = startDevSession(project.root);
    await expect.poll(() => existsSync(app.path) && app.value("Home")()).toBe(false);
    await expect.poll(session.output).toContain("HMR enabled");
    project.write("open", "");
    await expect.poll(() => existsSync(loadingPath)).toBe(true);

    return { app, session };
};

describe("gtkx dev refreshes", () => {
    it("restarts for a saved tsconfig.json, so that the next edit finds the providers of its contexts", async () => {
        using project = createProject();

        const app = writeProbedApp(
            project,
            `import { Greeting } from "./greeting.tsx"; import { ThemeContext } from "./theme.ts";`,
            `<ThemeContext value="dark"><Greeting /></ThemeContext>`,
        );

        project.write("tsconfig.json", "{}");
        project.write("src/theme.ts", themeContext);
        project.write("src/greeting.tsx", themed("Greeting", `"first"`, "./theme.ts"));

        await app.run(async () => {
            const { pid } = app.probes();
            project.write("tsconfig.json", "{ }");
            await expect.poll(() => app.probes().pid).not.toBe(pid);
            project.write("src/greeting.tsx", themed("Greeting", `"second"`, "./theme.ts"));
            await expect.poll(app.value("Greeting")).toBe("second");
        });
    });

    it("leaves the app alone when a lazy page that is not open is saved, and opens it with the saved code", async () => {
        using project = createProject();

        const app = writeProbedApp(
            project,
            `import { Home, ThemeContext } from "./home.tsx"; import { Status } from "./status.tsx";`,
            `<ThemeContext value="dark"><Status /><Home /></ThemeContext>`,
        );

        project.write("src/status.tsx", label("Status", `"first"`));
        project.write("src/page.tsx", label("Page", `"first"`));

        project.write(
            "src/home.tsx",
            `import { createContext, lazy, Suspense, use } from "react";
            import { useFlag, useProbe } from "./probe.ts";
            const Page = lazy(async () => ({ default: (await import("./page.tsx")).Page }));
            export const ThemeContext = createContext<string | null>(null);
            export const Home = () => {
                if (use(ThemeContext) === null) throw new Error("No ThemeContext provider");
                useProbe("Home", "home");
                return useFlag("open") ? <Suspense><Page /></Suspense> : null;
            };`,
        );

        await app.run(async () => {
            await expect.poll(app.value("Home")).toBe("home");
            const { pid, Home } = app.probes();
            project.write("src/page.tsx", label("Page", `"second"`));
            project.write("src/status.tsx", label("Status", `"second"`));
            await expect.poll(app.value("Status")).toBe("second");
            expect(app.probes().Page).toBeUndefined();
            project.write("open", "");
            await expect.poll(app.value("Page")).toBe("second");
            const { Page } = app.probes();
            project.write("src/page.tsx", label("Page", `"third"`));
            await expect.poll(app.value("Page")).toBe("third");
            expect(app.probes()).toMatchObject({ pid, Home, Page: { token: Page?.token } });
        });
    });

    it("keeps refreshing the app while a lazy page fails to load, and opens the page once it is fixed", async () => {
        using project = createProject();

        const app = writeProbedApp(
            project,
            `import { Home } from "./home.tsx"; import { Status } from "./status.tsx";`,
            `<Status /><Home />`,
        );

        const shared = `import { shared } from "./shared.ts";`;
        project.write("src/shared.ts", `export const shared = "first";`);
        project.write("src/status.tsx", label("Status", "shared", shared));
        project.write("src/page.tsx", label("Page", "shared", `${shared} throw new Error("Broken page");`));

        project.write(
            "src/home.tsx",
            `import { Component, lazy, Suspense } from "react";
            import { useFlag, useProbe } from "./probe.ts";
            const Page = lazy(async () => ({ default: (await import("./page.tsx")).Page }));
            class Boundary extends Component {
                state = { hasFailed: false };
                static getDerivedStateFromError = () => ({ hasFailed: true });
                render() { return this.state.hasFailed ? null : this.props.children; }
            }
            export const Home = () => {
                const isOpen = useFlag("open");
                const isOpenAgain = useFlag("again");
                useProbe("Home", isOpen);
                return isOpen ? <Boundary key={String(isOpenAgain)}><Suspense><Page /></Suspense></Boundary> : null;
            };`,
        );

        await app.run(async () => {
            const { pid } = app.probes();
            project.write("open", "");
            await expect.poll(app.value("Home")).toBe(true);
            project.write("src/shared.ts", `export const shared = "second";`);
            await expect.poll(app.value("Status")).toBe("second");
            project.write("src/page.tsx", label("Page", "shared", shared));
            project.write("src/shared.ts", `export const shared = "third";`);
            await expect.poll(app.value("Status")).toBe("third");
            project.write("again", "");
            await expect.poll(app.value("Page")).toBe("third");
            expect(app.probes().pid).toBe(pid);
        });
    });

    it.each([
        ["runs", label("Page", `"first"`)],
        ["does not load", label("Page", "missing", `import { missing } from "./missing.ts";`)],
    ])("opens a lazy page with the code saved while it loaded, when the older code %s", async (_name, page) => {
        using project = createProject();
        const { app, session } = await openLoadingPage(project, page);
        project.write("src/page.tsx", label("Page", `"saved"`));
        await expect.poll(session.output).toContain("Fast Refresh complete");
        project.write("loaded", "");
        await expect.poll(app.value("Page")).toBe("saved");
        await session.stop();
    });

    it("opens a lazy page that was saved while it loaded, once an error in it is fixed", async () => {
        using project = createProject();
        const broken = label("Page", `"broken"`, `throw new Error("Broken page");`);
        const { app, session } = await openLoadingPage(project, broken);
        project.write("src/page.tsx", `${broken}\n`);
        await expect.poll(session.output).toContain("Fast Refresh complete");
        project.write("loaded", "");
        await expect.poll(app.value("Failure")).toBe(true);
        project.write("src/page.tsx", label("Page", `"fixed"`));
        await expect.poll(app.value("Page")).toBe("fixed");
        await session.stop();
    });

    it("runs an import() again in the components that use it when the module it loaded is saved", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");
        const report = (text: string) => `export const report = ${JSON.stringify(text)};`;
        project.write("src/report.ts", report("first"));

        project.write(
            "src/home.tsx",
            `import { useEffect, useState } from "react";
            import { useProbe } from "./probe.ts";
            export const Home = () => {
                const [report, setReport] = useState("");
                useEffect(() => { void import("./report.ts").then((module) => setReport(module.report)); }, []);
                useProbe("Home", report);
                return null;
            };`,
        );

        await app.run(async () => {
            await expect.poll(app.value("Home")).toBe("first");
            const { pid, Home } = app.probes();
            project.write("src/report.ts", report("second"));
            await expect.poll(app.value("Home")).toBe("second");
            expect(app.probes()).toMatchObject({ pid, Home: { token: Home?.token } });
        });
    });

    it("keeps the modules that import a saved component or stylesheet, and the contexts they export", async () => {
        using project = createProject();

        const app = writeProbedApp(
            project,
            `import { Home, ThemeContext } from "./home.tsx"; import { Reader } from "./reader.tsx";`,
            `<ThemeContext value="dark"><Reader /><Home /></ThemeContext>`,
        );

        project.write("src/home.css", ".home { color: red; }");
        project.write("src/greeting.tsx", label("Greeting", `"first"`));
        project.write("src/reader.tsx", themed("Reader", `"first"`, "./home.tsx"));

        project.write(
            "src/home.tsx",
            `import { createContext } from "react";
            import { Greeting } from "./greeting.tsx";
            import "./home.css";
            export const ThemeContext = createContext<string | null>(null);
            export const Home = () => <Greeting />;`,
        );

        await app.run(async () => {
            await expect.poll(app.value("Greeting")).toBe("first");
            const { pid, Reader } = app.probes();
            project.write("src/greeting.tsx", label("Greeting", `"second"`));
            await expect.poll(app.value("Greeting")).toBe("second");
            project.write("src/reader.tsx", themed("Reader", `"second"`, "./home.tsx"));
            await expect.poll(app.value("Reader")).toBe("second");
            project.write("src/home.css", ".home { color: blue; }");
            project.write("src/reader.tsx", themed("Reader", `"third"`, "./home.tsx"));
            await expect.poll(app.value("Reader")).toBe("third");
            expect(app.probes()).toMatchObject({ pid, Reader: { token: Reader?.token } });
        });
    });

    it("reports the export that is not a component when an edit remounts what the providers of a context render", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");

        const theme = (value: string) =>
            `${label("Greeting", JSON.stringify(value))}
            import { createContext } from "react";
            export const ThemeContext = createContext("light");`;

        project.write("src/theme.tsx", theme("first"));
        project.write("src/counter.tsx", label("Counter", `"counter"`));

        project.write(
            "src/home.tsx",
            `import { GtkBox } from "@gtkx/jsx/gtk";
            import { Counter } from "./counter.tsx";
            import { Greeting, ThemeContext } from "./theme.tsx";
            export const Home = () => <ThemeContext value="dark"><GtkBox><Greeting /><Counter /></GtkBox></ThemeContext>;`,
        );

        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("HMR enabled");
        await expect.poll(app.value("Counter")).toBe("counter");
        const { pid, Counter } = app.probes();
        project.write("src/theme.tsx", theme("second"));
        await expect.poll(app.value("Greeting")).toBe("second");
        await expect.poll(() => app.probes().Counter?.token).not.toBe(Counter?.token);
        expect(app.probes().pid).toBe(pid);
        await session.stop();
        expect(session.output()).toMatch(/src\/theme\.tsx.*ThemeContext/);
    });

    it("reports the module that registers a GObject type when a module it imports is saved", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Panel } from "./panel.tsx";`, "<Panel />");
        const draw = (text: string) => `export const text = ${JSON.stringify(text)};`;
        project.write("src/draw.ts", draw("first"));

        project.write(
            "src/meter.ts",
            `import * as Gtk from "@gtkx/gi/gtk";
            import { registerClass } from "@gtkx/runtime";
            import { text } from "./draw.ts";
            import "./panel.tsx";
            class MeterBase extends Gtk.Widget {}
            export const Meter = registerClass(MeterBase, { typeName: "ExampleMeter" });
            export const meterText = text;`,
        );

        project.write("src/panel.tsx", label("Panel", "meterText", `import { meterText } from "./meter.ts";`));
        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("HMR enabled");
        await expect.poll(app.value("Panel")).toBe("first");
        const { pid } = app.probes();
        project.write("src/draw.ts", draw("second"));
        await expect.poll(app.value("Panel")).toBe("second");
        expect(app.probes().pid).not.toBe(pid);
        await session.stop();
        expect(session.output().match(/\/src\/(?:draw|meter|panel)\.tsx?/g)).toEqual(["/src/draw.ts", "/src/meter.ts"]);
    });

    it("restarts for a component renamed after a module it imports was saved", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");

        const home = (name: string) => `
            import { Greeting } from "./greeting.tsx";
            import { useProbe } from "./probe.ts";
            const ${name} = () => { useProbe("Home", ${JSON.stringify(name)}); return <Greeting />; };
            export { ${name} as Home };`;

        project.write("src/greeting.tsx", label("Greeting", `"first"`));
        project.write("src/home.tsx", home("First"));

        await app.run(async () => {
            project.write("src/greeting.tsx", label("Greeting", `"second"`));
            await expect.poll(app.value("Greeting")).toBe("second");
            project.write("src/home.tsx", home("Second"));
            await expect.poll(app.value("Home")).toBe("Second");
        });
    });

    it("refreshes every component that uses a saved module, also after one of them failed to load with it", async () => {
        using project = createProject();

        const app = writeProbedApp(
            project,
            `import { Failing } from "./failing.tsx"; import { Status } from "./status.tsx";`,
            "<Failing /><Status />",
        );

        const format = `import { format } from "./format.ts";`;
        project.write("src/format.ts", `export const format = () => "first";`);
        project.write("src/failing.tsx", label("Failing", "text", `${format} const text = format().toUpperCase();`));
        project.write("src/status.tsx", label("Status", "format()", format));

        await app.run(async () => {
            await expect.poll(app.value("Status")).toBe("first");
            const { pid } = app.probes();
            project.write("src/format.ts", "export const format = () => 2;");
            project.write("src/failing.tsx", label("Failing", "text", `${format} const text = format();`));
            await expect.poll(app.value("Failing")).toBe(2);
            await expect.poll(app.value("Status")).toBe(2);
            const loadedPath = join(project.root, "loaded");
            project.write("src/failing.tsx", "export const Failing = (;");

            project.write(
                "src/format.ts",
                `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(loadedPath)}, "");
                export const format = () => "third";`,
            );

            await expect.poll(() => existsSync(loadedPath)).toBe(true);
            project.write("src/failing.tsx", label("Failing", "format()", format));
            await expect.poll(app.value("Failing")).toBe("third");
            await expect.poll(app.value("Status")).toBe("third");
            expect(app.probes().pid).toBe(pid);
        });
    });

    it.each([
        {
            edit: "mounts the application element again",
            app: (version: string) => `
                import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
                import { useState } from "react";
                import { useProbe } from "./probe.ts";
                const Content = () => { useProbe("Content", ${JSON.stringify(version)}); return null; };
                export const App = () => {
                    ${version === "second" ? "useState(0);" : ""}
                    return (
                        <AdwApplication applicationId="org.gtkx.example">
                            <AdwApplicationWindow><Content /></AdwApplicationWindow>
                        </AdwApplication>
                    );
                };`,
        },
        {
            edit: "replaces the element in a construct-only prop",
            app: (version: string) => `
                import * as Gtk from "@gtkx/gi/gtk";
                import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
                import { GListStore } from "@gtkx/jsx/gio";
                import { GtkLabel, GtkShortcutController } from "@gtkx/jsx/gtk";
                import { useProbe } from "./probe.ts";
                const model = <GListStore key=${JSON.stringify(version)} itemType={Gtk.Shortcut} />;
                const Content = () => {
                    useProbe("Content", ${JSON.stringify(version)});
                    return <GtkLabel controllers={<GtkShortcutController model={model} />} />;
                };
                export const App = () => (
                    <AdwApplication applicationId="org.gtkx.example">
                        <AdwApplicationWindow><Content /></AdwApplicationWindow>
                    </AdwApplication>
                );`,
        },
    ])("restarts without an error in the app for an edit that $edit", async ({ app: source }) => {
        using project = createProject();
        const app = writeProbedApp(project, "", "");
        const errorsPath = join(project.root, "errors");
        project.write("src/app.tsx", source("first"));

        project.write(
            "src/index.tsx",
            `import { createRoot } from "@gtkx/react";
            import { appendFileSync } from "node:fs";
            import { App } from "./app.tsx";
            const report = (error) => appendFileSync(${JSON.stringify(errorsPath)}, String(error));
            process.on("uncaughtExceptionMonitor", report);
            process.on("uncaughtException", () => process.exit(1));
            createRoot(undefined, { onUncaughtError: (error) => { report(error); throw error; } }).render(<App />);`,
        );

        await app.run(async () => {
            const { pid } = app.probes();
            project.write("src/app.tsx", source("second"));
            await expect.poll(() => app.probes().pid).not.toBe(pid);
            await expect.poll(app.value("Content")).toBe("second");
            expect(existsSync(errorsPath)).toBe(false);
        });
    });

    it("keeps refreshing and restarting the app once the reader of its output exits", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Greeting } from "./greeting.tsx";`, "<Greeting />");
        project.write("src/greeting.tsx", label("Greeting", `"first"`));
        project.write("tsconfig.json", "{}");
        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("HMR enabled");
        await expect.poll(app.value("Greeting")).toBe("first");
        const { pid } = app.probes();
        session.closeOutput();
        project.write("src/greeting.tsx", label("Greeting", `"second"`));
        await expect.poll(app.value("Greeting")).toBe("second");
        expect(app.probes().pid).toBe(pid);
        project.write("tsconfig.json", "{ }");
        await expect.poll(() => app.probes().pid).not.toBe(pid);
        await session.stop();
    });

    it("mounts a component again when an edit adds a hook inside the arguments of another hook", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Total } from "./total.tsx";`, "<Total />");

        project.write(
            "src/hooks.ts",
            `import { useRef, useState } from "react";
            export const useSelected = (select) => select(useState(["a", "b"])[0]);
            export const useStable = (select) => useRef(select).current;`,
        );

        const total = (select: string) =>
            label("Total", `useSelected(${select})`, `import { useSelected, useStable } from "./hooks.ts";`);

        project.write("src/total.tsx", total("(items) => items.length"));

        await app.run(async () => {
            const { pid, Total } = app.probes();
            project.write("src/total.tsx", total("useStable((items) => items.length * 2)"));
            await expect.poll(app.value("Total")).toBe(4);
            expect(app.probes().pid).toBe(pid);
            expect(app.probes().Total?.token).not.toBe(Total?.token);
        });
    });

    it("refreshes a memoized component whose type an assertion keeps, and keeps its state", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Greeting } from "./greeting.tsx";`, "<Greeting />");

        const greeting = (value: string) =>
            `import { memo } from "react";
            ${label("Text", JSON.stringify(value)).replace("export const", "const")}
            export const Greeting = memo(Text) as typeof Text;`;

        project.write("src/greeting.tsx", greeting("first"));

        await app.run(async () => {
            const { pid, Text } = app.probes();
            project.write("src/greeting.tsx", greeting("second"));
            await expect.poll(app.value("Text")).toBe("second");
            expect(app.probes()).toMatchObject({ pid, Text: { token: Text?.token } });
        });
    });

    it("mounts the components of a module with a @refresh reset comment again at each edit", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Greeting } from "./greeting.tsx";`, "<Greeting />");
        const greeting = (value: string) => `// @refresh reset${label("Greeting", JSON.stringify(value))}`;
        project.write("src/greeting.tsx", greeting("first"));

        await app.run(async () => {
            const { pid, Greeting } = app.probes();
            project.write("src/greeting.tsx", greeting("second"));
            await expect.poll(app.value("Greeting")).toBe("second");
            expect(app.probes().pid).toBe(pid);
            expect(app.probes().Greeting?.token).not.toBe(Greeting?.token);
        });
    });

    it("builds a new element for an edit that changes a construct-only prop and keeps the component's state", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Shortcuts } from "./shortcuts.tsx";`, "<Shortcuts />");

        const shortcuts = (cssName: string) => `
            import * as Gio from "@gtkx/gi/gio";
            import * as Gtk from "@gtkx/gi/gtk";
            import { GtkLabel, GtkShortcutController } from "@gtkx/jsx/gtk";
            import { useEffect, useMemo, useRef } from "react";
            import { useProbe } from "./probe.ts";
            export const Shortcuts = () => {
                const model = useMemo(() => Gio.ListStore.new(Gtk.Shortcut), []);
                const labelRef = useRef<Gtk.Label>(null);
                const controllerRef = useRef<Gtk.ShortcutController>(null);
                useProbe("Shortcuts", ${JSON.stringify(cssName)});
                useEffect(() => {
                    if (labelRef.current?.getCssName() !== ${JSON.stringify(cssName)}) throw new Error("Stale label");
                    if (controllerRef.current?.getWidget() !== labelRef.current) throw new Error("Stale controller");
                });
                return (
                    <GtkLabel
                        ref={labelRef}
                        cssName=${JSON.stringify(cssName)}
                        controllers={<GtkShortcutController ref={controllerRef} model={model} />}
                    />
                );
            };`;

        project.write("src/shortcuts.tsx", shortcuts("first"));

        await app.run(async () => {
            const { pid, Shortcuts } = app.probes();
            project.write("src/shortcuts.tsx", shortcuts("second"));
            await expect.poll(app.value("Shortcuts")).toBe("second");
            project.write("src/shortcuts.tsx", shortcuts("third"));
            await expect.poll(app.value("Shortcuts")).toBe("third");
            expect(app.probes()).toMatchObject({ pid, Shortcuts: { token: Shortcuts?.token } });
        });
    });

    it("builds a new element for an edit that changes a construct-only prop first given after the mount", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Credits } from "./credits.tsx";`, "<Credits />");

        const credits = (person: string) => `
            import { GtkAboutDialog } from "@gtkx/jsx/gtk";
            import { useEffect, useState } from "react";
            import { useProbe } from "./probe.ts";
            export const Credits = () => {
                const [isLoaded, setIsLoaded] = useState(false);
                useProbe("Credits", ${JSON.stringify(person)} + " " + isLoaded);
                useEffect(() => setIsLoaded(true), []);
                const sections = isLoaded ? [{ sectionName: "Testers", people: [${JSON.stringify(person)}] }] : [];
                return <GtkAboutDialog creditSections={sections} />;
            };`;

        project.write("src/credits.tsx", credits("first"));

        await app.run(async () => {
            await expect.poll(app.value("Credits")).toBe("first true");
            const { pid, Credits } = app.probes();
            project.write("src/credits.tsx", credits("second"));
            await expect.poll(app.value("Credits")).toBe("second true");
            project.write("src/credits.tsx", credits("third"));
            await expect.poll(app.value("Credits")).toBe("third true");
            expect(app.probes()).toMatchObject({ pid, Credits: { token: Credits?.token } });
        });
    });

    it("pauses the media stream that an edit of a construct-only prop replaces", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Player } from "./player.tsx";`, "<Player />");

        project.write(
            "src/clock.ts",
            `import { ParamFlags, paramSpecInt } from "@gtkx/gi/gobject";
            import * as Gtk from "@gtkx/gi/gtk";
            import { createElementComponent } from "@gtkx/react";
            import { registerClass } from "@gtkx/runtime";
            const flags = ParamFlags.READWRITE | ParamFlags.CONSTRUCT_ONLY;
            const Clock = registerClass(class extends Gtk.MediaStream {
                vfuncPlay() { return true; }
                vfuncPause() {}
            }, { typeName: "ExampleClock", properties: { rate: paramSpecInt("rate", null, null, 0, 9, 0, flags) } });
            export const ClockElement = createElementComponent("ExampleClock", Clock);`,
        );

        const player = (rate: number) => `
            import { GtkMediaControls } from "@gtkx/jsx/gtk";
            import { useEffect, useRef, useState } from "react";
            import { ClockElement } from "./clock.ts";
            import { useProbe } from "./probe.ts";
            export const Player = () => {
                const streamRef = useRef(null);
                const streams = useRef(new Set());
                const [playing, setPlaying] = useState("");
                useProbe("Player", playing);
                useEffect(() => {
                    streams.current.add(streamRef.current);
                    setPlaying([...streams.current].map((stream) => stream.getPlaying()).join(" "));
                });
                return <GtkMediaControls mediaStream={<ClockElement ref={streamRef} rate={${String(rate)}} playing />} />;
            };`;

        project.write("src/player.tsx", player(1));

        await app.run(async () => {
            await expect.poll(app.value("Player")).toBe("true");
            project.write("src/player.tsx", player(2));
            await expect.poll(app.value("Player")).toBe("false true");
        });
    });

    it("keeps the elements whose construct-only props an edit leaves alone", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Choices } from "./choices.tsx";`, "<Choices />");

        const choices = (text: string) => `
            import * as Gtk from "@gtkx/gi/gtk";
            import { GListStore } from "@gtkx/jsx/gio";
            import { GtkBox, GtkDropDown, GtkLabel, GtkShortcutController, GtkStringList } from "@gtkx/jsx/gtk";
            import { useEffect, useRef, useState } from "react";
            import { useProbe } from "./probe.ts";
            export const Choices = () => {
                const [strings, setStrings] = useState(["one"]);
                const [isKept, setIsKept] = useState(true);
                const listRef = useRef(null);
                const controllerRef = useRef(null);
                const kept = useRef(null);
                useProbe("Choices", ${JSON.stringify(text)} + " " + strings.length + " " + isKept);
                useEffect(() => setStrings(["one", "two"]), []);
                useEffect(() => {
                    if (strings.length === 1) return;
                    kept.current ??= [listRef.current, controllerRef.current];
                    setIsKept(kept.current[0] === listRef.current && kept.current[1] === controllerRef.current);
                });
                return (
                    <GtkBox
                        controllers={
                            <GtkShortcutController
                                ref={controllerRef}
                                model={<GListStore itemType={Gtk.Shortcut} onItemsChanged={() => undefined} />}
                            />
                        }
                    >
                        <GtkLabel label=${JSON.stringify(text)} />
                        <GtkDropDown model={<GtkStringList ref={listRef} strings={strings} />} />
                    </GtkBox>
                );
            };`;

        project.write("src/choices.tsx", choices("first"));

        await app.run(async () => {
            await expect.poll(app.value("Choices")).toBe("first 2 true");
            const { pid, Choices } = app.probes();
            project.write("src/choices.tsx", choices("second"));
            await expect.poll(app.value("Choices")).toBe("second 2 true");
            project.write("src/choices.tsx", choices("third"));
            await expect.poll(app.value("Choices")).toBe("third 2 true");
            expect(app.probes()).toMatchObject({ pid, Choices: { token: Choices?.token } });
        });
    });

    it("keeps restoring the controlled prop of an element that an edit builds anew", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Search } from "./search.tsx";`, "<Search />");

        const search = (cssName: string) => `
            import { GtkSearchBar } from "@gtkx/jsx/gtk";
            import { useEffect, useRef, useState } from "react";
            import { useProbe } from "./probe.ts";
            export const Search = () => {
                const barRef = useRef(null);
                const [restored, setRestored] = useState("");
                useProbe("Search", restored);
                useEffect(() => {
                    const bar = barRef.current;
                    bar.setSearchMode(false);
                    const timer = setTimeout(() => setRestored(bar.getCssName() + " " + bar.getSearchMode()), 50);
                    return () => clearTimeout(timer);
                }, []);
                return <GtkSearchBar ref={barRef} cssName=${JSON.stringify(cssName)} searchModeEnabled />;
            };`;

        project.write("src/search.tsx", search("first"));

        await app.run(async () => {
            await expect.poll(app.value("Search")).toBe("first true");
            const { pid, Search } = app.probes();
            project.write("src/search.tsx", search("second"));
            await expect.poll(app.value("Search")).toBe("second true");
            expect(app.probes()).toMatchObject({ pid, Search: { token: Search?.token } });
        });
    });

    it("applies an edit that adds or drops the import of a module, also one whose file comes later", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");
        const suffix = (text: string) => `export const suffix = ${JSON.stringify(text)};`;

        const greeting = (text: string) =>
            `import { suffix } from "./suffix.ts"; export const greeting = ${JSON.stringify(text)} + suffix;`;

        const home = (value: string, imports = "") =>
            label("Home", value, `import { suffix } from "./suffix.ts"; ${imports}`);

        project.write("src/suffix.ts", suffix("!"));
        project.write("src/greeting.ts", greeting("hello"));
        project.write("src/home.tsx", home("suffix"));

        await app.run(async () => {
            const { pid, Home } = app.probes();
            project.write("src/home.tsx", home("greeting", `import { greeting } from "./greeting.ts";`));
            await expect.poll(app.value("Home")).toBe("hello!");
            project.write("src/greeting.ts", greeting("goodbye"));
            await expect.poll(app.value("Home")).toBe("goodbye!");
            const attemptedPath = join(project.root, "attempted");

            project.write(
                "src/attempt.ts",
                `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(attemptedPath)}, "");
                export const attempt = "in the end ";`,
            );

            const later = `import { attempt } from "./attempt.ts"; import { later } from "./later.ts";`;
            project.write("src/home.tsx", home("attempt + later + suffix", later));
            await expect.poll(() => existsSync(attemptedPath)).toBe(true);
            project.write("src/later.ts", `export const later = "later";`);
            await expect.poll(app.value("Home")).toBe("in the end later!");
            rmSync(join(project.root, "src/greeting.ts"));
            project.write("src/suffix.ts", suffix("?"));
            await expect.poll(app.value("Home")).toBe("in the end later?");
            project.write("src/home.tsx", home("suffix"));
            await expect.poll(app.value("Home")).toBe("?");
            project.write("src/later.ts", `export const later = "never";`);
            rmSync(join(project.root, "src/attempt.ts"));
            project.write("src/suffix.ts", suffix("."));
            await expect.poll(app.value("Home")).toBe(".");
            expect(app.probes()).toMatchObject({ pid, Home: { token: Home?.token } });
        });
    });

    it("loads modules again once the file that one of them could not import is created", async () => {
        using project = createProject();

        const app = writeProbedApp(
            project,
            `import { Home } from "./home.tsx"; import { LazyPage } from "./lazy-page.tsx";`,
            "<Home /><LazyPage />",
        );

        const attemptedPath = (name: string) => join(project.root, `attempted-${name}`);

        const attempt = (name: string, source: string) => {
            project.write(
                `src/${name}-attempt.ts`,
                `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(attemptedPath(name))}, "");`,
            );

            project.write(
                `src/${name}-inner.ts`,
                `import "./${name}-attempt.ts"; export { default as text } from ${JSON.stringify(source)};`,
            );

            project.write(`src/${name}.ts`, `export { text } from "./${name}-inner.ts";`);
        };

        project.write("package.json", JSON.stringify({ type: "module", imports: { "#/*": "./src/*" } }));
        attempt("lazy", "./lazy-text.ts");

        project.write(
            "src/lazy-page.tsx",
            `import { useEffect, useState } from "react";
            import { useFlag, useProbe } from "./probe.ts";
            export const LazyPage = () => {
                const isOpen = useFlag("open");
                const [text, setText] = useState("closed");
                useEffect(() => {
                    if (isOpen) import("./lazy.ts").then(({ text }) => setText(text), () => setText("failed"));
                }, [isOpen]);
                useProbe("LazyPage", text);
                return null;
            };`,
        );

        project.write("src/home.tsx", label("Home", `"home"`));

        await app.run(async () => {
            const { pid, Home } = app.probes();

            for (const [name, source, path, content] of [
                ["relative", "./relative-text.ts", "src/relative-text.ts", `export default "relative";`],
                ["aliased", "#/aliased-text.ts", "src/aliased-text.ts", `export default "aliased";`],
                ["raw", "./raw-text.txt?raw", "src/raw-text.txt", "raw"],
            ] as const) {
                attempt(name, source);
                project.write("src/home.tsx", label("Home", "text", `import { text } from "./${name}.ts";`));
                await expect.poll(() => existsSync(attemptedPath(name))).toBe(true);
                project.write(path, content);
                await expect.poll(app.value("Home")).toBe(name);
            }

            project.write("open", "");
            await expect.poll(app.value("LazyPage")).toBe("failed");
            project.write("src/lazy-text.ts", `export default "lazy";`);
            await expect.poll(app.value("LazyPage")).toBe("lazy");
            expect(app.probes()).toMatchObject({ pid, Home: { token: Home?.token } });
        });
    });

    it("runs the new code of a module that was deleted and created again while no other imported it", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");
        const imports = `import { code } from "./code.ts";`;
        const code = (value: string) => `export const code = ${JSON.stringify(value)};`;
        project.write("src/code.ts", code("first"));
        project.write("src/home.tsx", label("Home", "code", imports));

        await app.run(async () => {
            const { pid } = app.probes();
            project.write("src/home.tsx", label("Home", `"none"`));
            await expect.poll(app.value("Home")).toBe("none");
            rmSync(join(project.root, "src/code.ts"));

            for (const value of ["deleted", "still deleted"]) {
                project.write("src/home.tsx", label("Home", JSON.stringify(value)));
                await expect.poll(app.value("Home")).toBe(value);
            }

            project.write("src/code.ts", code("second"));
            project.write("src/home.tsx", label("Home", "code", imports));
            await expect.poll(app.value("Home")).toBe("second");
            expect(app.probes().pid).toBe(pid);
        });
    });

    it("starts the application again once a file imported by an alias is back", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");
        const greeting = (text: string) => `export const greeting = ${JSON.stringify(text)};`;
        project.write("package.json", JSON.stringify({ type: "module", imports: { "#/*": "./src/*" } }));
        project.write("src/greeting.ts", greeting("first"));
        project.write("src/home.tsx", label("Home", "greeting", `import { greeting } from "#/greeting.ts";`));
        const session = startDevSession(project.root);
        await expect.poll(() => existsSync(app.path)).toBe(true);
        await expect.poll(session.output).toContain("HMR enabled");
        rmSync(join(project.root, "src/greeting.ts"));
        await expect.poll(session.output).toContain("Waiting for a change");
        project.write("src/greeting.ts", greeting("second"));
        await expect.poll(app.value("Home")).toBe("second");
        await session.stop();
    });

    it("starts the application once the font that it imports is created", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");
        project.write("src/home.tsx", label("Home", "family", `import family from "../data/probe.ttf?font";`));
        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("Waiting for a change");
        expect(existsSync(app.path)).toBe(false);
        project.write("data/probe.ttf", readFileSync(new URL("fixtures/probe.ttf", import.meta.url)));
        await expect.poll(() => existsSync(app.path) && app.value("Home")()).toBe("GTKX Probe");
        await session.stop();
    });

    it("names the missing file that a saved module imports with ?url, and loads the module once it is created", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");
        project.write("src/home.tsx", label("Home", `"home"`));
        const session = startDevSession(project.root);
        await expect.poll(() => existsSync(app.path)).toBe(true);
        await expect.poll(session.output).toContain("HMR enabled");

        for (const [source, path] of [
            ["./logo.png?url", "src/logo.png"],
            ["/data/template.txt?url", "data/template.txt"],
        ] as const) {
            project.write("src/home.tsx", label("Home", "path", `import path from ${JSON.stringify(source)};`));
            await expect.poll(session.output).toContain(source);
            project.write(path, "");
            await expect.poll(app.value("Home")).toBe(join(project.root, path));
        }

        await session.stop();
    });

    it("restarts for a saved module that the application uses or loads while its entry is still loading", async () => {
        using project = createProject();

        const app = writeProbedApp(
            project,
            `import { useProbe } from "./probe.ts";
            import { Status } from "./status.tsx";
            import { text } from "./text.ts";
            await import("./gate.ts");
            const Entry = ({ value }) => { useProbe("Entry", value); return null; };`,
            "<Status /><Entry value={text} />",
        );

        const loadingPath = join(project.root, "loading");
        const loadingPid = () => Number(readFileSync(loadingPath, "utf8"));

        const gate = (wait: string) =>
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(loadingPath)}, String(process.pid));
            ${wait}`;

        project.write(
            "gtkx.config.ts",
            `import { readFileSync } from "node:fs";
            const load = (id) => (id.endsWith("/gate.ts") ? readFileSync(id, "utf8") : undefined);
            export default {
                applicationId: "org.gtkx.example",
                codegen: false,
                vite: { plugins: [{ name: "gate", enforce: "pre", load }] },
            };`,
        );

        project.write("src/text.ts", `export const text = "first";`);
        project.write("src/status.tsx", label("Status", "text", `import { text } from "./text.ts";`));
        project.write("src/gate.ts", gate("await new Promise(() => setInterval(() => {}, 1000));"));

        await withSession("dev", project.root, loadingPath, async () => {
            const pid = loadingPid();
            project.write("src/text.ts", `export const text = "second";`);
            await expect.poll(loadingPid).toSatisfy((current: number) => current > 0 && current !== pid);
            project.write("src/gate.ts", gate(""));
            await expect.poll(() => existsSync(app.path)).toBe(true);
            await expect.poll(app.value("Entry")).toBe("second");
            expect(app.probes().Status?.value).toBe("second");
        });
    });

    it("restarts for an import that reaches a stylesheet and for a dropped one that ran a module for its effects", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import { Home } from "./home.tsx";`, "<Home />");
        project.write("src/effect.ts", "globalThis.effect = true;");
        project.write("src/styled.css", ".styled { color: red; }");
        project.write("src/theme.ts", `import "./styled.css"; export const theme = "styled";`);
        project.write("src/styled.ts", `export { theme } from "./theme.ts";`);

        project.write(
            "src/broken.ts",
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(join(project.root, "broken"))}, "");
            throw new Error("Not ready");`,
        );

        const home = (imports = "") => label("Home", "globalThis.effect ?? false", imports);
        project.write("src/home.tsx", home());

        await app.run(async () => {
            const initial = app.probes();
            expect(initial.Home?.value).toBe(false);
            project.write("src/home.tsx", home('import "./broken.ts"; import "./effect.ts";'));
            await expect.poll(() => existsSync(join(project.root, "broken"))).toBe(true);
            project.write("src/broken.ts", "export {};");
            await expect.poll(app.value("Home")).toBe(true);
            expect(app.probes().pid).toBe(initial.pid);
            project.write("src/home.tsx", home());
            await expect.poll(app.value("Home")).toBe(false);
            const { pid } = app.probes();
            expect(pid).not.toBe(initial.pid);
            project.write("src/home.tsx", label("Home", "theme", `import { theme } from "./styled.ts";`));
            await expect.poll(app.value("Home")).toBe("styled");
            expect(app.probes().pid).not.toBe(pid);
        });
    });

    it("restarts for a font that is replaced or created again, also while the page that imports it is not open", async () => {
        using project = createProject();

        const app = writeProbedApp(
            project,
            `import { Home } from "./home.tsx"; import { Pages } from "./pages.tsx";`,
            "<Home /><Pages />",
        );

        const probeFont = readFileSync(new URL("fixtures/probe.ttf", import.meta.url), "latin1");
        const inFont = (text: string) => Buffer.from(text, "utf16le").swap16().toString("latin1");

        const writeFont = (path: string, name: string) => {
            project.write(path, Buffer.from(probeFont.replaceAll(inFont("Probe"), inFont(name)), "latin1"));
        };

        const writeFontLabel = (path: string, name: string, font: string) => {
            project.write(
                path,
                label(
                    name,
                    "listed",
                    `import { FontMap } from "@gtkx/gi/pangocairo";
                    import family from ${JSON.stringify(font)};
                    const names = FontMap.getDefault().listFamilies().map((family) => family.getName());
                    const listed = names.find((name) => name === family);`,
                ),
            );
        };

        writeFont("data/title.ttf", "Probe");
        writeFont("data/page.ttf", "Probe");
        writeFontLabel("src/home.tsx", "Home", "../data/title.ttf?font");
        writeFontLabel("src/page.tsx", "Page", "../data/page.ttf?font");

        project.write(
            "src/pages.tsx",
            `import { lazy, Suspense } from "react";
            import { useFlag } from "./probe.ts";
            const Page = lazy(async () => ({ default: (await import("./page.tsx")).Page }));
            export const Pages = () => (useFlag("open") ? <Suspense><Page /></Suspense> : null);`,
        );

        const session = startDevSession(project.root);
        await expect.poll(() => existsSync(app.path) && app.value("Home")()).toBe("GTKX Probe");
        await expect.poll(session.output).toContain("HMR enabled");
        writeFont("data/title.ttf", "Other");
        await expect.poll(app.value("Home")).toBe("GTKX Other");
        const { pid } = app.probes();
        writeFont("data/page.ttf", "Third");
        await expect.poll(() => app.probes().pid).not.toBe(pid);
        project.write("open", "");
        await expect.poll(app.value("Page")).toBe("GTKX Third");
        rmSync(join(project.root, "data/title.ttf"));
        await expect.poll(session.output).toContain("Waiting for a change");
        writeFont("data/title.ttf", "Again");
        await expect.poll(app.value("Home")).toBe("GTKX Again");
        await session.stop();
    });

    it("restarts for a font that was missing when the app started, but searches no files when a picture is saved", async () => {
        using project = createProject();
        const app = writeProbedApp(project, `import "./searches.ts"; import { Home } from "./home.tsx";`, "<Home />");
        const searchesPath = join(project.root, "searches");

        project.write(
            "src/searches.ts",
            `import fs, { appendFileSync } from "node:fs";
            import { syncBuiltinESMExports } from "node:module";
            const { globSync } = fs;
            fs.globSync = (...args) => {
                appendFileSync(${JSON.stringify(searchesPath)}, "searched ");
                return globSync(...args);
            };
            syncBuiltinESMExports();`,
        );

        project.write("src/home.tsx", label("Home", `"first"`));
        project.write("src/page.tsx", `import family from "../data/page.ttf?font"; export const Page = () => family;`);
        const session = startDevSession(project.root);
        await expect.poll(session.output).toContain("HMR enabled");
        await expect.poll(app.value("Home")).toBe("first");
        const { pid } = app.probes();
        project.write("data/picture.png", "picture");
        project.write("src/home.tsx", label("Home", `"second"`));
        await expect.poll(app.value("Home")).toBe("second");
        expect(app.probes().pid).toBe(pid);
        expect(existsSync(searchesPath)).toBe(false);
        project.write("data/page.ttf", readFileSync(new URL("fixtures/probe.ttf", import.meta.url)));
        await expect.poll(() => app.probes().pid).not.toBe(pid);
        await session.stop();
    });

    it("restarts for a new module with a font that a component of a workspace package starts to import", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const root = join(project.root, "apps/recipes");
        const probePath = join(root, "probe.json");
        const probe = () => JSON.parse(readFileSync(probePath, "utf8")) as { pid: number; isListed: boolean };

        const writeBadge = (family: string, imports = "") => {
            project.write(
                "packages/ui/src/index.tsx",
                `import { FontMap } from "@gtkx/gi/pangocairo";
                import { GtkLabel } from "@gtkx/jsx/gtk";
                import { useEffect } from "react";
                import { writeFileSync } from "node:fs";
                ${imports}
                export const Badge = () => {
                    useEffect(() => {
                        const families = FontMap.getDefault().listFamilies().map((family) => family.getName());
                        const isListed = families.includes(${family});
                        writeFileSync(${JSON.stringify(probePath)}, JSON.stringify({ pid: process.pid, isListed }));
                    });
                    return <GtkLabel label={${family}} />;
                };`,
            );
        };

        project.write(
            "apps/recipes/package.json",
            JSON.stringify({ name: "recipes", type: "module", dependencies: { "@studio/ui": "*" } }),
        );

        project.write(
            "apps/recipes/gtkx.config.ts",
            'export default { applicationId: "org.gtkx.example", codegen: false };',
        );

        project.write(
            "apps/recipes/src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { Badge } from "@studio/ui";
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow><Badge /></AdwApplicationWindow>
                </AdwApplication>
            );`,
        );

        project.write(
            "packages/ui/package.json",
            JSON.stringify({
                name: "@studio/ui",
                type: "module",
                exports: "./src/index.tsx",
                peerDependencies: { "@gtkx/react": "*" },
            }),
        );

        project.write("packages/ui/fonts/probe.ttf", readFileSync(new URL("fixtures/probe.ttf", import.meta.url)));
        writeBadge('"Unlisted"');
        mkdirSync(join(project.root, "node_modules/@studio"), { recursive: true });
        symlinkSync("../../packages/ui", join(project.root, "node_modules/@studio/ui"), "dir");

        await withSession("dev", root, probePath, async () => {
            const { pid } = probe();
            expect(probe().isListed).toBe(false);
            project.write("packages/ui/src/family.ts", 'export { default } from "../fonts/probe.ttf?font";');
            writeBadge("family", 'import family from "./family.ts";');
            await expect.poll(() => probe().isListed).toBe(true);
            expect(probe().pid).not.toBe(pid);
        });
    });
});
