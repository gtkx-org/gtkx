import {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempDisposableSync,
    readdirSync,
    readFileSync,
    realpathSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

type Manifest = { name: string; private?: boolean; files?: string[] };

const workspace = fileURLToPath(new URL("../../..", import.meta.url));

const readManifest = (directory: string): Manifest =>
    JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as Manifest;

const link = (target: string, path: string) => {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(relative(dirname(path), target), path, "dir");
};

const installedEntries = (modules: string): string[] =>
    existsSync(modules)
        ? readdirSync(modules)
              .filter((entry) => !entry.startsWith("."))
              .flatMap((entry) =>
                  entry.startsWith("@") ? readdirSync(join(modules, entry)).map((name) => `${entry}/${name}`) : [entry],
              )
        : [];

const PROJECT_PACKAGES = [
    "cairo",
    "cli",
    "components",
    "config",
    "css",
    "forms",
    "i18n",
    "native",
    "react",
    "runtime",
    "storybook",
    "testing",
    "utils",
    "vitest",
];
const APP_PACKAGES = ["cairo", "cli", "config", "css", "mcp", "react", "runtime", "testing"];
const LINKED_PACKAGES: Set<string> = new Set(["@gtkx/native"]);
const GENERATED_PACKAGES: Set<string> = new Set(["@gtkx/gi", "@gtkx/jsx"]);
const PUBLISHED_PACKAGES: Map<string, string> = new Map(
    readdirSync(join(workspace, "packages"))
        .map((entry) => join(workspace, "packages", entry))
        .filter((source) => existsSync(join(source, "package.json")) && readManifest(source).private !== true)
        .map((source) => [readManifest(source).name, source]),
);

const virtualPath = (root: string, name: string) =>
    join(root, "node_modules/.pnpm", `${name.replace("/", "+")}@0.0.0`, "node_modules", name);

/**
 * Installs the published GTKX packages with pnpm's default isolated layout: each is copied once into
 * `node_modules/.pnpm/<id>/node_modules` under `root`, beside links to its own dependencies.
 */
const installPackages = (root: string) => {
    for (const [name, source] of PUBLISHED_PACKAGES) {
        const target = virtualPath(root, name);

        if (LINKED_PACKAGES.has(name)) {
            link(source, target);
            continue;
        }

        mkdirSync(target, { recursive: true });
        cpSync(join(source, "package.json"), join(target, "package.json"));

        for (const entry of readManifest(source).files ?? []) {
            if (!entry.startsWith("!") && existsSync(join(source, entry))) {
                cpSync(join(source, entry), join(target, entry), { recursive: true });
            }
        }

        for (const dependency of installedEntries(join(source, "node_modules"))) {
            if (GENERATED_PACKAGES.has(dependency)) {
                continue;
            }

            const sibling = join(dirname(target), relative(dirname(name), dependency));
            const internal = PUBLISHED_PACKAGES.has(dependency) ? virtualPath(root, dependency) : null;

            if (lstatSync(sibling, { throwIfNoEntry: false }) === undefined) {
                link(internal ?? realpathSync(join(source, "node_modules", dependency)), sibling);
            }
        }
    }
};

/**
 * A project that generates its own bindings gets a real install layout: the GTKX packages are copied as pnpm installs
 * them, so they and the dev runner of its own CLI import the bindings it generates. A project that does not generate,
 * with `codegen: false`, the default, links the workspace packages and, through `linkWorkspaceBindings`, shares the
 * workspace's store with the runner. Generate only when the test is about generation or needs the project's own store.
 * A project with `glitter: true` links the workspace's `@gtkx/glitter`.
 */
const createProject = (config: Record<string, unknown> = {}) => {
    const directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-test-"));
    const root = directory.path;
    const settings: Record<string, unknown> = {
        applicationId: "org.gtkx.example",
        codegen: false,
        agents: { reference: false, rules: false },
        ...config,
    };
    const write = (path: string, content: string | Buffer) => {
        const target = join(root, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
    };
    mkdirSync(join(root, "node_modules/@gtkx"), { recursive: true });
    if (settings.codegen === false) {
        for (const name of PROJECT_PACKAGES) {
            symlinkSync(join(workspace, "packages", name), join(root, "node_modules/@gtkx", name), "dir");
        }
    } else {
        installPackages(root);
        for (const name of PROJECT_PACKAGES) {
            link(virtualPath(root, `@gtkx/${name}`), join(root, "node_modules/@gtkx", name));
        }
    }
    const glitter = settings.glitter === true ? ["@gtkx/glitter"] : [];
    for (const name of ["@types", "react", "csstype", "tsx", "vitest", ...glitter]) {
        symlinkSync(join(workspace, "node_modules", name), join(root, "node_modules", name), "dir");
    }
    write(
        "package.json",
        JSON.stringify({ name: "cli-example", version: "1.0.0", type: "module", license: "MIT", dependencies: {} }),
    );
    write("gtkx.config.ts", `export default ${JSON.stringify(settings)};`);
    write("src/index.ts", 'export const greeting = "hello from build";');
    return { root, write, [Symbol.dispose]: () => directory[Symbol.dispose]() };
};

const linkWorkspaceBindings = (root: string) => {
    for (const name of ["gi", "jsx"]) {
        symlinkSync(join(workspace, "node_modules/.gtkx", name), join(root, "node_modules/@gtkx", name), "dir");
    }
};

/**
 * A pnpm workspace with pnpm's default isolated layout: every published GTKX package is installed once at its root,
 * and each app links only its direct dependencies.
 */
const createPnpmWorkspace = (apps: Record<string, Record<string, unknown>>) => {
    const directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-pnpm-"));
    const root = directory.path;
    const write = (path: string, content: string) => {
        const target = join(root, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
    };
    installPackages(root);

    const linkApp = (app: string) => {
        for (const name of APP_PACKAGES) {
            link(virtualPath(root, `@gtkx/${name}`), join(root, app, "node_modules/@gtkx", name));
        }

        for (const name of ["@types/react", "@types/node", "react", "vitest"]) {
            link(realpathSync(join(workspace, "node_modules", name)), join(root, app, "node_modules", name));
        }
    };

    write("package.json", JSON.stringify({ name: "studio", private: true, type: "module" }));
    write("pnpm-workspace.yaml", "packages:\n  - apps/*\n  - packages/*\n");

    for (const [app, config] of Object.entries(apps)) {
        write(`apps/${app}/package.json`, JSON.stringify({ name: app, version: "1.0.0", type: "module" }));
        write(
            `apps/${app}/gtkx.config.ts`,
            `export default ${JSON.stringify({ agents: { reference: false, rules: false }, ...config })};`,
        );
        linkApp(`apps/${app}`);
    }

    return {
        root,
        write,
        linkApp,
        cli: (app: string) => join(root, "apps", app, "node_modules/@gtkx/cli/bin/gtkx.js"),
        tsc: join(workspace, "node_modules/.bin/tsc"),
        [Symbol.dispose]: () => directory[Symbol.dispose](),
    };
};

/**
 * An app whose behaviors module takes its behavior from the module that defines the element and imports
 * `@gtkx/react`, and whose entry imports that module before anything else. `report` is an expression for a
 * function that receives the labels the behavior applied; the entry imports `writeFileSync` and `quit` for it.
 */
const writeBehaviorsApp = (project: ReturnType<typeof createProject>, report: string) => {
    linkWorkspaceBindings(project.root);
    project.write(
        "src/plot.tsx",
        `import * as Gtk from "@gtkx/gi/gtk";
        import type { GtkDrawingAreaProps } from "@gtkx/jsx/gtk";
        import { createElementComponent } from "@gtkx/react";
        import { defineBehavior, defineElements } from "@gtkx/react/config";
        import { registerClass } from "@gtkx/runtime";
        class PlotBase extends Gtk.DrawingArea {
            labels: string[] = [];
        }
        const Plot = registerClass(PlotBase, { typeName: "ExamplePlot" });
        type PlotProps = GtkDrawingAreaProps<InstanceType<typeof Plot>> & { labels?: string[] };
        export const PlotElement = createElementComponent<PlotProps>("ExamplePlot", Plot);
        const labels = defineBehavior<InstanceType<typeof Plot>, PlotProps>({
            update: (plot, _prev, next) => {
                plot.labels = next.labels ?? [];
                return ["labels"];
            },
        });
        export const plotElements = defineElements({ ExamplePlot: { behaviors: [labels] } });`,
    );
    project.write("src/elements.ts", 'export { plotElements as default } from "./plot.tsx";');
    project.write(
        "src/index.tsx",
        `import { PlotElement } from "./plot.tsx";
        import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
        import { createRoot, quit } from "@gtkx/react";
        import { writeFileSync } from "node:fs";
        const report: (labels: string) => void = ${report};
        createRoot().render(
            <AdwApplication applicationId="org.gtkx.example">
                <AdwApplicationWindow>
                    <PlotElement labels={["Mon", "Tue"]} ref={(plot) => void (plot && report(plot.labels.join(",")))} />
                </AdwApplicationWindow>
            </AdwApplication>
        );`,
    );
};

export { createPnpmWorkspace, createProject, linkWorkspaceBindings, writeBehaviorsApp };
