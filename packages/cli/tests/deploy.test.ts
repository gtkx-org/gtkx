import type { AddressInfo } from "node:net";
import { cacheDir, downloadGlitter, GLITTER_VERSION, readElfInfo, readOptionalElfInfo } from "@gtkx/utils";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
    chmodSync,
    copyFileSync,
    cpSync,
    existsSync,
    globSync,
    mkdirSync,
    mkdtempDisposableSync,
    readFileSync,
    readdirSync,
    readlinkSync,
    realpathSync,
    rmSync,
    statSync,
    symlinkSync,
    watch,
    writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { parse } from "yaml";
import { compileShared } from "./compile-shared.js";
import { invoke } from "./invoke.js";
import { createPnpmWorkspace, createProject, linkWorkspaceBindings } from "./project.js";

const LIBRARY_DIRECTORIES = ["/usr/lib64", "/usr/lib/x86_64-linux-gnu", "/usr/lib/aarch64-linux-gnu", "/usr/lib"];
const ELF_MACHINES = { arm64: 183, x64: 62 };
const FOREIGN_ARCH = process.arch === "arm64" ? "x64" : "arm64";

const VENDORED_FILES = {
    "docs/notes.txt": null,
    "lib/libstudio.so": "libstudio.so.1.2",
    "lib/libstudio.so.1": "libstudio.so.1.2",
    "lib/libstudio.so.1.2": null,
    "lib64/libstudio.so": "../lib/libstudio.so.1.2",
    "lib64/libstudio.so.1": "../lib/libstudio.so.1.2",
    "lib64/libstudio.so.1.2": "../lib/libstudio.so.1.2",
};

const installedLibrary = (soname: string): string => {
    const path = LIBRARY_DIRECTORIES.map((directory) => join(directory, soname)).find(existsSync);

    if (path === undefined) {
        throw new Error(`${soname} is not installed in a system library directory`);
    }

    return realpathSync(path);
};

const writeGir = (
    project: ReturnType<typeof createProject>,
    namespace: string,
    sharedLibrary: string,
    include = { name: "GLib", version: "2.0" },
): void => {
    project.write(
        `gir/${namespace}-1.0.gir`,
        `<?xml version="1.0"?>
        <repository version="1.0" xmlns="http://www.gtk.org/introspection/core/1.0"
          xmlns:c="http://www.gtk.org/introspection/c/1.0">
          <include name="${include.name}" version="${include.version}"/>
          <namespace name="${namespace}" version="1.0" shared-library="${sharedLibrary}" c:prefix="${namespace}">
            <function name="ping" c:identifier="${namespace.toLowerCase()}_ping">
              <return-value transfer-ownership="none"><type name="none"/></return-value>
            </function>
          </namespace>
        </repository>`,
    );
};

const startSystemBus = async (): Promise<void> => {
    onTestFinished(await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" })));
    vi.stubEnv("DBUS_SYSTEM_BUS_ADDRESS", process.env.DBUS_SESSION_BUS_ADDRESS);
};

const renderSchema = (id: string, count = 3): string =>
    `<schemalist>
        <schema id="${id}" path="/${id.replaceAll(".", "/")}/">
            <key name="count" type="i"><default>${String(count)}</default></key>
        </schema>
    </schemalist>`;

const writeSchemas = (directory: string, schemas: Record<string, string>): void => {
    mkdirSync(directory, { recursive: true });

    for (const [id, schema] of Object.entries(schemas)) {
        writeFileSync(join(directory, `${id}.gschema.xml`), schema);
    }
};

const createFlatpakInstallationInMemory = () => mkdtempDisposableSync("/dev/shm/gtkx-flatpak-installation-");
const flatpak = (...args: string[]) => promisify(execFile)("flatpak", args);

const installRuntime = async (
    directory: string,
    name: string,
    sharedLibraries: string[],
    schemas: Record<string, string> = {},
): Promise<void> => {
    const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
    const ref = `${name}/${arch}/1`;
    const build = join(directory, "runtime");
    const libraries = join(build, "usr/lib", `${arch}-linux-gnu`);
    const repository = join(directory, "repository");
    mkdirSync(libraries, { recursive: true });
    mkdirSync(join(build, "files"));
    writeFileSync(join(build, "metadata"), `[Runtime]\nname=${name}\nruntime=${ref}\nsdk=${ref}\n`);

    for (const sharedLibrary of sharedLibraries) {
        writeFileSync(join(libraries, sharedLibrary), "");
    }

    writeSchemas(join(build, "usr/share/glib-2.0/schemas"), schemas);
    await flatpak("build-export", "--runtime", "--disable-sandbox", repository, build, "1");
    await flatpak("install", "--user", "--noninteractive", "--no-related", repository, `runtime/${ref}`);
};

const compileLinked = (directory: string, name: string, needed: string[], args: string[] = []): string => {
    using stubs = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-stubs-"));
    const output = join(directory, name);

    needed.forEach((soname) => {
        compileShared(join(stubs.path, soname), "", [`-Wl,-soname,${soname}`]);
    });

    const links = needed.map((soname) => `-l:${soname}`);
    compileShared(output, "", [`-L${stubs.path}`, "-Wl,--no-as-needed", ...links, ...args]);

    return output;
};

const retarget = (path: string): void => {
    const library = readFileSync(path);
    library.writeUInt16LE(ELF_MACHINES[FOREIGN_ARCH], 0x12);
    writeFileSync(path, library);
};

const installAddons = (root: string, addons: Record<string, string>): void => {
    const native = join(root, "node_modules/.pnpm/@gtkx+native@0.0.0/node_modules/@gtkx/native");
    rmSync(native);
    mkdirSync(native);

    for (const file of ["index.js", "main.js", "package.json"]) {
        copyFileSync(new URL(`../../native/${file}`, import.meta.url), join(native, file));
    }

    for (const [arch, addon] of Object.entries(addons)) {
        copyFileSync(addon, join(native, `native.linux-${arch}-gnu.node`));
    }
};

const serveRegistryThroughProxy = async (name: string, version: string, tarball: Buffer): Promise<string[]> => {
    const requests: string[] = [];
    const registry = "http://registry.example";

    const server = createServer((request, response) => {
        const path = decodeURIComponent(new URL(request.url ?? "", registry).pathname);
        requests.push(path);

        if (path === `/${name}/${version}`) {
            const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
            response.end(JSON.stringify({ dist: { tarball: `${registry}/package.tgz`, integrity } }));
        } else {
            response.writeHead(path === "/package.tgz" ? 200 : 404).end(tarball);
        }
    }).listen(0, "127.0.0.1");

    await once(server, "listening");
    vi.stubEnv("npm_config_registry", registry);
    vi.stubEnv("HTTP_PROXY", `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    vi.stubEnv("NO_PROXY", "nodejs.org");

    onTestFinished(() => {
        vi.unstubAllEnvs();
        server.closeAllConnections();
        server.close();
    });

    return requests;
};

const packForeignGlitter = (installed: string, directory: string): Buffer => {
    const base = join(directory, "package/base");
    mkdirSync(base, { recursive: true });

    for (const file of ["glitter.node", "lib", "NOTICE", "VERSION"]) {
        cpSync(join(installed, file), join(base, file), { recursive: true });
    }

    for (const path of globSync("**/*", { cwd: base }).map((file) => join(base, file))) {
        if (statSync(path).isFile() && readOptionalElfInfo(path) !== null) {
            retarget(path);
        }
    }

    const relations = { depends: ["libforeign1"], recommends: [] };
    writeFileSync(join(base, "depends.json"), JSON.stringify({ deb: relations, rpm: relations }));

    return execFileSync("tar", ["-c", "-I", "gzip -1", "-C", directory, "package"], { maxBuffer: Infinity });
};

const createCompileCacheProject = (node: Record<string, unknown> = {}) => {
    const project = createProject({
        applicationIcon: "icon.svg",
        deploy: {
            name: "CLI Example",
            summary: "Exercises the deployment command",
            categories: ["Utility"],
            description: ["An example application used to exercise real deployment output."],
            developer: { name: "GTKX", email: "hello@gtkx.dev" },
            license: "MIT",
            node: { source: "host", shouldStrip: false, ...node },
        },
    });

    linkWorkspaceBindings(project.root);
    project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
    project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

    project.write(
        "src/index.ts",
        'import { getCompileCacheDir } from "node:module";\nprocess.stdout.write(String(getCompileCacheDir()));',
    );

    return project;
};

const stageApp = async (root: string): Promise<{ launcher: string; appRun: string }> => {
    await invoke(["deploy", "--cwd", root, "--print-manifests", "--target", "appimage"]);
    const build = join(root, "build", process.arch);
    const appDir = join(build, "targets/appimage");
    symlinkSync(join(build, "stage"), join(appDir, "usr"), "dir");

    return { launcher: join(build, "stage/bin/cli-example"), appRun: join(appDir, "AppRun") };
};

const startInstalled = async (script: string, cacheHome: string): Promise<string> => {
    const { stdout } = await promisify(execFile)("sh", [script], {
        env: {
            ...process.env,
            TMPDIR: cacheHome,
            XDG_CACHE_HOME: cacheHome,
            NODE_COMPILE_CACHE: undefined,
            NODE_DISABLE_COMPILE_CACHE: undefined,
        },
        timeout: 30_000,
    });

    return stdout;
};

const packageDepends = async (
    sharedLibraries: Record<string, string>,
    { extraFiles = {}, addon }: { extraFiles?: Record<string, string>; addon?: string } = {},
): Promise<Record<"deb" | "rpm", string[]> & { output: string }> => {
    using project = createProject({
        codegen: true,
        applicationIcon: "icon.svg",
        libraries: Object.keys(sharedLibraries).map((namespace) => `${namespace}-1.0`),
        girPath: ["gir"],
        deploy: {
            name: "CLI Example",
            summary: "Exercises the deployment command",
            categories: ["Utility"],
            description: ["An example application used to exercise real deployment output."],
            developer: { name: "GTKX", email: "hello@gtkx.dev" },
            license: "MIT",
            node: { source: "host", shouldStrip: false },
            extraFiles,
        },
    });

    project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
    project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

    for (const [namespace, sharedLibrary] of Object.entries(sharedLibraries)) {
        writeGir(project, namespace, sharedLibrary);
    }

    if (addon !== undefined) {
        project.write("src/addon.node", readFileSync(addon));
        project.write("src/index.ts", 'import addon from "./addon.node?url"; process.stdout.write(addon);');
    }

    const output = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"]);

    const depends = (packager: string) =>
        (
            parse(
                readFileSync(join(project.root, "build", process.arch, "targets", packager, "nfpm.yaml"), "utf8"),
            ) as {
                depends: string[];
            }
        ).depends;

    return { deb: depends("deb"), rpm: depends("rpm"), output };
};

const createHelperProject = (config: Record<string, unknown>, deploy: Record<string, unknown>) => {
    const project = createProject({
        applicationIcon: "icon.svg",
        ...config,
        deploy: {
            name: "CLI Example",
            summary: "Exercises the deployment command",
            categories: ["Utility"],
            description: ["An example application used to exercise real deployment output."],
            developer: { name: "GTKX", email: "hello@gtkx.dev" },
            license: "MIT",
            ...deploy,
        },
    });

    onTestFinished(() => {
        project[Symbol.dispose]();
    });

    project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
    project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

    for (const entry of ["src/index.ts", "src/report.ts"]) {
        project.write(
            entry,
            'import * as GLib from "@gtkx/gi/glib"; process.stdout.write(String(GLib.getMonotonicTime()));',
        );
    }

    return project;
};

const createNamedPackagesProject = (deploy: Record<string, unknown> = {}) => {
    const project = createHelperProject(
        {},
        {
            node: { source: "host", shouldStrip: false },
            deb: { packageName: "example-deb", compression: "none" },
            rpm: { packageName: "example-rpm", compression: "zstd" },
            ...deploy,
        },
    );

    linkWorkspaceBindings(project.root);

    project.write(
        "src/index.ts",
        `import { readThirdPartyNotices } from "@gtkx/runtime";
        process.stdout.write(JSON.stringify(readThirdPartyNotices()));`,
    );

    return project;
};

const createSettingsProject = (
    deploy: Record<string, unknown> = {},
    config: { settingsSchemas: string[]; glitter?: boolean } = { settingsSchemas: [] },
) => {
    const project = createHelperProject(config, { node: { source: "host", shouldStrip: false }, ...deploy });
    linkWorkspaceBindings(project.root);
    project.write("data/org.gtkx.example.gschema.xml", renderSchema("org.gtkx.example"));

    for (const entry of ["src/index.ts", "src/report.ts"]) {
        project.write(
            entry,
            `import { readSetting } from "@gtkx/react/settings";
            import schema from "../data/org.gtkx.example.gschema.xml";
            process.stdout.write(String(readSetting(schema, "count")));`,
        );
    }

    const systemSchemas = join(project.root, "system-schemas");
    writeSchemas(systemSchemas, Object.fromEntries(config.settingsSchemas.map((id) => [id, renderSchema(id)])));
    vi.stubEnv("GSETTINGS_SCHEMA_DIR", systemSchemas);

    onTestFinished(() => {
        vi.unstubAllEnvs();
    });

    return project;
};

const deployHelperCommand = async (
    glitterLibraries: string[] = [],
): Promise<{ root: string; build: string; output: string }> => {
    const project = createHelperProject(
        { libraries: ["GtkSource-5"], glitter: true },
        {
            node: { source: "host", shouldStrip: false },
            extraFiles: { "lib/cli-example-report": "dist-report" },
            rpm: { extraFiles: { "/opt/cli-example-audit": "dist-report" } },
        },
    );

    linkWorkspaceBindings(project.root);

    project.write(
        "src/report.ts",
        `import { readFileSync } from "node:fs";
        import * as GLib from "@gtkx/gi/glib";
        GLib.getMonotonicTime();
        process.stdout.write(readFileSync("/proc/self/maps", "utf8"));`,
    );

    await invoke(["build", "src/report.ts", "--cwd", project.root, "--out", "dist-report"]);
    compileLinked(join(project.root, "dist-report"), "libstudio-report.so.1", ["libstudio-usb.so.1"]);

    for (const library of glitterLibraries) {
        compileLinked(join(project.root, "dist-report/glitter/lib"), library, []);
    }

    const output = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"]);

    return { root: project.root, build: join(project.root, "build", process.arch), output };
};

const deployHelpers = async (
    future: Record<string, unknown>,
    writeHelpers: (helpers: string) => void = () => {},
): Promise<(directory: string) => [string, number][]> => {
    const project = createHelperProject(
        { codegen: true, future },
        {
            extraFiles: { "lib/cli-example-helpers": "helpers" },
            deb: { extraFiles: { "/opt/cli-example-report": "helpers/report" } },
        },
    );

    const own = compileLinked(project.root, "own.node", []);
    const foreign = compileLinked(project.root, "foreign.node", []);
    retarget(foreign);
    installAddons(project.root, { [process.arch]: own, [FOREIGN_ARCH]: foreign });
    await invoke(["build", "src/report.ts", "--cwd", project.root, "--out", "helpers/report"]);
    writeHelpers(join(project.root, "helpers"));
    await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb", "--arch", FOREIGN_ARCH]);

    return (directory) => {
        const packaged = join(project.root, "build", FOREIGN_ARCH, directory);

        return readdirSync(packaged, { recursive: true, encoding: "utf8" })
            .toSorted()
            .flatMap((path) => {
                const file = join(packaged, path);
                const info = existsSync(file) && statSync(file).isFile() ? readOptionalElfInfo(file) : null;

                return info === null ? [] : [[path, info.machine]];
            });
    };
};

const stubFlatpak = (directory: string, builder: string): void => {
    const tools = {
        flatpak: `import { writeFileSync } from "node:fs";
        const [command, , target] = process.argv.slice(2);
        if (command === "info") process.exit(1);
        if (command === "build-bundle") writeFileSync(target, "bundle");`,
        "flatpak-builder": builder,
    };

    for (const [name, source] of Object.entries(tools)) {
        writeFileSync(join(directory, name), `#!${process.execPath}\n${source}`);
        chmodSync(join(directory, name), 0o755);
    }
};

const packagedContents = (directory: string, module: unknown): string[] => {
    const {
        type,
        path,
        paths = [],
        sources = [],
        modules = [],
    } = module as { type?: string; path?: string; paths?: string[]; sources?: unknown[]; modules?: unknown[] };

    const files = [...(path === undefined ? [] : [path]), ...paths].map((file) => resolve(directory, file));

    return [
        ...files.map((file) => (type === "dir" ? readdirSync(file).join() : readFileSync(file, "utf8"))),
        ...[...sources, ...modules].flatMap((nested) => packagedContents(directory, nested)),
    ];
};

const createModulesProject = (mode: string, modules: unknown[], future: Record<string, boolean>) => {
    const project = createHelperProject(
        { future },
        {
            homepage: "https://gtkx.dev",
            node: { source: "host", shouldStrip: false },
            flatpak: {
                mode,
                source: { url: "https://example.org/cli-example.git", commit: "0".repeat(40) },
                modules,
            },
        },
    );

    linkWorkspaceBindings(project.root);
    project.write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n");
    const directory = join(project.root, "build", process.arch, "targets/flatpak");
    const deploy = () => invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak"]);

    const manifestModules = (): Record<string, unknown>[] => {
        const manifest = readFileSync(join(directory, "org.gtkx.example.yml"), "utf8");

        return (parse(manifest) as { modules: Record<string, unknown>[] }).modules.slice(0, -1);
    };

    return { ...project, directory, deploy, manifestModules };
};

const writeVendor = (project: ReturnType<typeof createProject>): void => {
    const vendor = join(project.root, "vendor");
    project.write("vendor/lib/libstudio.so.1.2", "library\n");
    project.write("shared/notes.txt", "notes\n");
    symlinkSync("libstudio.so.1.2", join(vendor, "lib/libstudio.so.1"));
    symlinkSync(join(vendor, "lib/libstudio.so.1"), join(vendor, "lib/libstudio.so"));
    symlinkSync("lib", join(vendor, "lib64"));
    symlinkSync("../shared", join(vendor, "docs"));
};

const filesBelow = (directory: string): Record<string, string | null> =>
    Object.fromEntries(
        readdirSync(directory, { recursive: true, withFileTypes: true })
            .filter((entry) => !entry.isDirectory())
            .map((entry) => {
                const path = join(entry.parentPath, entry.name);

                return [relative(directory, path), entry.isSymbolicLink() ? readlinkSync(path) : null];
            }),
    );

describe("gtkx deploy", () => {
    it("writes deployment manifests and stages a real built application", async () => {
        using project = createProject({
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                node: { source: "path", path: "tools/node", shouldStrip: false },
                extraFiles: {
                    "share/man/man1/cli-example.1": "packaging/cli-example.1",
                    "share/bash-completion/completions/cli-example": "packaging/cli-example.bash",
                    "share/cli-example/presets/default.json": "packaging/default.json",
                    "lib/cli-example-report": "dist-report",
                },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("packaging/cli-example.1", ".TH CLI-EXAMPLE 1\n");
        project.write("packaging/cli-example.bash", "complete -W --help cli-example\n");
        project.write("packaging/default.json", "{}\n");
        project.write("dist-report/bundle.mjs", 'import "./assets/glib-CzVA7iGT.mjs";\n');
        project.write("dist-report/assets/glib-CzVA7iGT.mjs", "export {};\n");
        project.write("dist-report/gtkx.node", "native\n");
        chmodSync(join(project.root, "dist-report/gtkx.node"), 0o755);
        const nodeLicense = "Node.js is licensed for use as follows: vendored runtime license";
        project.write("vendor/node/LICENSE", nodeLicense);
        mkdirSync(join(project.root, "vendor/node/bin"));
        copyFileSync(process.execPath, join(project.root, "vendor/node/bin/node"));
        mkdirSync(join(project.root, "tools"));
        symlinkSync("../vendor/node/bin/node", join(project.root, "tools/node"));

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
        );

        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");

        project.write(
            "gtkx.config.ts",
            config.replace('"codegen":false', '"codegen":false,"applicationIcon":"icon.svg"'),
        );

        project.write(
            "data/org.gtkx.example.gschema.xml",
            `<?xml version="1.0" encoding="UTF-8"?>
            <schemalist>
                <schema id="org.gtkx.example" path="/org/gtkx/example/">
                    <key name="font" type="s"><default>'Monospace 12'</default></key>
                </schema>
            </schemalist>`,
        );

        project.write(
            "src/index.ts",
            'import schema from "../data/org.gtkx.example.gschema.xml";\nprocess.stdout.write(schema.id);',
        );

        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "appimage,deb,flatpak,rpm"]);
        const build = join(project.root, "build", process.arch);

        const contents = (packager: string) =>
            (
                parse(readFileSync(join(build, "targets", packager, "nfpm.yaml"), "utf8")) as {
                    contents: { dst: string; type?: string; file_info?: { mode: number } }[];
                }
            ).contents;

        const packaged = (packager: string) => contents(packager).map((content) => content.dst);

        for (const packager of ["deb", "rpm"]) {
            expect(packaged(packager).filter((path) => /\/gschemas\.compiled$|\.gschema\.xml$/.test(path))).toEqual([
                "/usr/lib/cli-example/gschemas.compiled",
                "/usr/lib/cli-example/org.gtkx.example.gschema.xml",
            ]);
        }

        expect(
            contents("rpm")
                .filter((content) => content.type === "dir" && content.dst.startsWith("/usr/share"))
                .map((content) => content.dst),
        ).toEqual(["/usr/share/cli-example", "/usr/share/cli-example/presets", "/usr/share/licenses/cli-example"]);

        const helper = (packager: string) =>
            Object.fromEntries(
                contents(packager)
                    .filter((content) => content.dst.startsWith("/usr/lib/cli-example-report"))
                    .map((content) => [content.dst, content.type ?? content.file_info?.mode]),
            );

        const helperFiles = {
            "/usr/lib/cli-example-report/assets/glib-CzVA7iGT.mjs": 0o644,
            "/usr/lib/cli-example-report/bundle.mjs": 0o644,
            "/usr/lib/cli-example-report/gtkx.node": 0o755,
        };

        expect(helper("deb")).toEqual(helperFiles);

        expect(helper("rpm")).toEqual({
            ...helperFiles,
            "/usr/lib/cli-example-report": "dir",
            "/usr/lib/cli-example-report/assets": "dir",
        });

        expect(contents("rpm").map((content) => content.dst)).not.toContain("/usr/lib");

        expect(readFileSync(join(build, "stage/lib/cli-example-report/assets/glib-CzVA7iGT.mjs"), "utf8")).toBe(
            "export {};\n",
        );

        const flatpak = parse(readFileSync(join(build, "targets/flatpak/org.gtkx.example.yml"), "utf8")) as {
            modules: { "post-install"?: string[] }[];
        };

        expect(flatpak.modules.at(-1)?.["post-install"]).toBeUndefined();

        expect(
            readFileSync(join(build, "stage/share/applications/org.gtkx.example.desktop"), "utf8").split("\n"),
        ).toContain("StartupWMClass=example");

        expect(readFileSync(join(build, "stage/share/metainfo/org.gtkx.example.metainfo.xml"), "utf8")).not.toContain(
            "<translation",
        );

        const files = readdirSync(join(project.root, "build"), { recursive: true }).map(String);

        expect(files).toEqual(
            expect.arrayContaining([
                expect.stringContaining("targets/deb/nfpm.yaml"),
                expect.stringContaining("targets/rpm/nfpm.yaml"),
                expect.stringContaining("targets/flatpak/org.gtkx.example.yml"),
            ]),
        );

        expect(files.some((file) => file.endsWith("bundle.mjs"))).toBe(true);

        expect(
            readFileSync(join(project.root, "build", process.arch, "targets/flatpak/org.gtkx.example.yml"), "utf8"),
        ).toContain("separate-locales: false");

        const notices = readFileSync(
            join(project.root, "build", process.arch, "overlay/rpm/share/licenses/cli-example/THIRD-PARTY-NOTICES"),
            "utf8",
        );

        expect(notices).toContain(nodeLicense);
    });

    it("packages a stable and a beta build with one settings schema, so that they install side by side", async () => {
        const project = createSettingsProject();

        project.write(
            "gtkx.beta.config.ts",
            `import { mergeConfig } from "@gtkx/config";
            import base from "./gtkx.config.js";
            export default mergeConfig(base, {
                applicationId: "org.gtkx.example.Beta",
                deploy: { binaryName: "cli-example-beta" },
            });`,
        );

        const packagedFiles = async (config: string): Promise<string[]> => {
            const args = ["--config", config, "--print-manifests", "--target", "deb"];
            await invoke(["deploy", "--cwd", project.root, ...args]);
            const path = join(project.root, "build", process.arch, "targets/deb/nfpm.yaml");

            return (parse(readFileSync(path, "utf8")) as { contents: { dst: string }[] }).contents.map(
                ({ dst }) => dst,
            );
        };

        const stable = await packagedFiles("gtkx.config.ts");
        const beta = await packagedFiles("gtkx.beta.config.ts");
        expect(stable).toContain("/usr/lib/cli-example/org.gtkx.example.gschema.xml");
        expect(beta).toContain("/usr/lib/cli-example-beta/org.gtkx.example.gschema.xml");
        expect(beta.filter((file) => stable.includes(file))).toEqual([]);
    });

    it("reads the packaged defaults of a setting under any prefix, in the app and its helper command alike", async () => {
        const project = createSettingsProject({ extraFiles: { "lib/cli-example-report": "dist-report" } });
        await invoke(["build", "src/report.ts", "--cwd", project.root, "--out", "dist-report"]);
        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "rpm"]);
        const prefix = join(project.root, "opt/cli-example");
        cpSync(join(project.root, "build", process.arch, "stage"), prefix, { recursive: true });
        const share = join(project.root, "system");
        const systemSchemas = join(share, "glib-2.0/schemas");
        writeSchemas(systemSchemas, { "org.gtkx.example": renderSchema("org.gtkx.example") });
        writeFileSync(join(systemSchemas, "50_site.gschema.override"), "[org.gtkx.example]\ncount=8\n");
        await promisify(execFile)("glib-compile-schemas", ["--strict", systemSchemas]);

        const read = async (command: string, dataDirs: string): Promise<string> => {
            const { stdout } = await promisify(execFile)(
                process.execPath,
                [join(prefix, "lib", command, "bundle.mjs")],
                {
                    env: { ...process.env, GSETTINGS_BACKEND: "memory", XDG_DATA_DIRS: dataDirs },
                    timeout: 30_000,
                },
            );

            return stdout;
        };

        const systemDirs = process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share";

        for (const dataDirs of [systemDirs, `${share}:${systemDirs}`]) {
            expect(await read("cli-example", dataDirs)).toBe("3");
            expect(await read("cli-example-report", dataDirs)).toBe("3");
        }
    });

    it("warns about the settings schemas that no listed or known package provides", async () => {
        const schemas = ["org.gnome.desktop.example", "org.gtk.gtk4.example", "org.gtkx.daemon", "org.gtkx.shipped"];
        const project = createSettingsProject({}, { settingsSchemas: schemas, glitter: true });
        const extraFiles = { "share/glib-2.0/schemas": "shipped" };
        writeSchemas(join(project.root, "shipped"), { "org.gtkx.shipped": renderSchema("org.gtkx.shipped") });

        const warnedPackages = async (config: Record<string, unknown>): Promise<Record<string, string[]>> => {
            project.write(
                "gtkx.warned.config.ts",
                `import { mergeConfig } from "@gtkx/config";
                import base from "./gtkx.config.js";
                export default mergeConfig(base, ${JSON.stringify({ applicationId: "org.gtkx.example", ...config })});`,
            );

            const args = ["--config", "gtkx.warned.config.ts", "--print-manifests", "--target", "deb,rpm"];
            const lines = (await invoke(["deploy", "--cwd", project.root, ...args])).split("\n");

            return Object.fromEntries(
                schemas.map((id) => [
                    id,
                    ["deb", "rpm"].filter((packager) =>
                        lines.some((line) => line.includes(id) && line.includes(`deploy.depends.${packager}`)),
                    ),
                ]),
            );
        };

        expect(await warnedPackages({ glitter: false })).toEqual({
            "org.gnome.desktop.example": [],
            "org.gtk.gtk4.example": [],
            "org.gtkx.daemon": ["deb", "rpm"],
            "org.gtkx.shipped": ["deb", "rpm"],
        });

        expect(await warnedPackages({ deploy: { depends: { deb: ["gtkx-daemon"] }, extraFiles } })).toEqual({
            "org.gnome.desktop.example": [],
            "org.gtk.gtk4.example": ["rpm"],
            "org.gtkx.daemon": ["rpm"],
            "org.gtkx.shipped": [],
        });
    });

    it("warns about the settings schemas that the Flatpak's runtime and Glitter lack, and compiles those the app ships for others", async () => {
        using installation = createFlatpakInstallationInMemory();
        vi.stubEnv("FLATPAK_USER_DIR", join(installation.path, "user"));
        const glitterSchema = "org.gtk.gtk4.Settings.FileChooser";
        const schemas = ["org.gtkx.runtime", "org.gtkx.daemon", "org.gtkx.shipped", glitterSchema];

        const project = createSettingsProject(
            {
                extraFiles: { "share/glib-2.0/schemas": "shipped" },
                flatpak: { runtime: "org.gtkx.Platform", runtimeVersion: "1" },
            },
            { settingsSchemas: schemas, glitter: true },
        );

        writeSchemas(join(project.root, "shipped"), { "org.gtkx.shipped": renderSchema("org.gtkx.shipped") });

        await installRuntime(installation.path, "org.gtkx.Platform", [], {
            "org.gtkx.runtime": renderSchema("org.gtkx.runtime"),
        });

        const output = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak"]);
        const warnings = output.split("\n").filter((line) => line.includes("deploy.flatpak.modules"));
        expect(schemas.filter((id) => warnings.some((line) => line.includes(id)))).toEqual(["org.gtkx.daemon"]);
        const path = join(project.root, "build", process.arch, "targets/flatpak/org.gtkx.example.yml");
        const manifest = parse(readFileSync(path, "utf8")) as { modules: { "post-install"?: string[] }[] };

        expect(manifest.modules.at(-1)?.["post-install"]).toEqual([
            "glib-compile-schemas ${FLATPAK_DEST}/share/glib-2.0/schemas",
        ]);
    });

    it("sets the window class of an app that declares its translation domain", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
            },
        });

        linkWorkspaceBindings(project.root);

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                gtkx: { translationDomain: "example-studio" },
            }),
        );

        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

        project.write(
            "src/index.ts",
            'import { getPrgname } from "@gtkx/gi/glib";\nprocess.stdout.write(String(getPrgname()));',
        );

        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"]);
        const stage = join(project.root, "build", process.arch, "stage");

        const { stdout } = await promisify(execFile)(process.execPath, [join(stage, "lib/cli-example/bundle.mjs")], {
            timeout: 30_000,
        });

        expect(readFileSync(join(stage, "share/applications/org.gtkx.example.desktop"), "utf8").split("\n")).toContain(
            `StartupWMClass=${stdout}`,
        );
    });

    it("installs the files that deploy.deb and deploy.rpm list outside the prefix", async () => {
        const manifest = "/etc/chromium/native-messaging-hosts/org.gtkx.example.json";
        const changelog = "/usr/share/doc/cli-example/changelog.Debian.gz";
        const changes = gzipSync("cli-example (1.0.0-1) stable; urgency=low\n");

        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                homepage: "https://gtkx.dev",
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                deb: {
                    compression: "none",
                    extraFiles: { [manifest]: "packaging/chromium.json", [changelog]: "packaging/changelog.gz" },
                },
                rpm: {
                    compression: "zstd",
                    extraFiles: {
                        [manifest]: "packaging/chromium.json",
                        "/etc/sudoers.d/cli-example": { source: "packaging/sudoers", mode: "0440" },
                        "/opt/cli-example": "packaging/pages",
                    },
                },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        project.write("packaging/chromium.json", '{ "name": "org.gtkx.example" }\n');
        project.write("packaging/changelog.gz", changes);
        project.write("packaging/sudoers", "%wheel ALL = NOPASSWD: /usr/bin/cli-example\n");
        project.write("packaging/pages/[id].html", "<p>Example</p>\n");
        await invoke(["deploy", "--cwd", project.root, "--target", "deb,rpm"]);

        const [deb, rpm] = ["deb", "rpm"].map((packager) =>
            globSync(join(project.root, `build/out/*.${packager}`)).join(""),
        );

        const run = async (tool: string, ...args: string[]) =>
            (await promisify(execFile)(tool, args)).stdout.split("\n");

        const outsidePrefix = (line: string) => line.length > 0 && !line.startsWith("/usr/");
        expect(await run("dpkg-deb", "--info", String(deb), "conffiles")).toEqual([manifest, ""]);

        expect(await run("dpkg-deb", "--contents", String(deb))).toContainEqual(
            expect.stringMatching(new RegExp(String.raw`^-rw-r--r-- .* \.${manifest}$`)),
        );

        await run("dpkg-deb", "--extract", String(deb), join(project.root, "extracted"));
        expect(readFileSync(join(project.root, "extracted", changelog))).toEqual(changes);

        expect(
            (
                await run(
                    "rpm",
                    "-qp",
                    "--qf",
                    String.raw`[%{FILENAMES} %{FILEMODES:perms} %{FILEFLAGS:fflags}\n]`,
                    String(rpm),
                )
            ).filter(outsidePrefix),
        ).toEqual([
            "/etc/chromium drwxr-xr-x ",
            "/etc/chromium/native-messaging-hosts drwxr-xr-x ",
            `${manifest} -rw-r--r-- cn`,
            "/etc/sudoers.d/cli-example -r--r----- cn",
            "/opt/cli-example drwxr-xr-x ",
            "/opt/cli-example/[id].html -rw-r--r-- ",
        ]);
    });

    it("keeps a $ in the metadata of a deb and an RPM as written", async () => {
        const maintainer = "Studio $HOME <hello@gtkx.dev>";
        const homepage = "https://gtkx.dev/$HOME";
        const summary = "Track every $5 of $HOME";
        const description = "Save $5 a month on ${HOME} and $HOME.";
        const relation = { rpm: ["cli-example($HOME)"] };

        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary,
                categories: ["Utility"],
                description: [description],
                developer: { name: "Studio $HOME", email: "hello@gtkx.dev" },
                homepage,
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                depends: relation,
                relations: {
                    recommends: relation,
                    suggests: relation,
                    provides: relation,
                    conflicts: relation,
                    replaces: relation,
                },
                deb: { compression: "none", fields: { "XB-Note": "$5 of $HOME" } },
                rpm: { compression: "zstd" },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        await invoke(["deploy", "--cwd", project.root, "--target", "deb,rpm"]);

        const [deb, rpm] = ["deb", "rpm"].map((packager) =>
            globSync(join(project.root, `build/out/*.${packager}`)).join(""),
        );

        const run = async (tool: string, ...args: string[]) =>
            (await promisify(execFile)(tool, args)).stdout.trimEnd().split("\n");

        expect(
            await run("dpkg-deb", "--field", String(deb), "Maintainer", "Homepage", "XB-Note", "Description"),
        ).toEqual([
            `Maintainer: ${maintainer}`,
            `Homepage: ${homepage}`,
            "XB-Note: $5 of $HOME",
            `Description: ${summary}`,
            ` ${description}`,
        ]);

        const tags = ["VENDOR", "PACKAGER", "URL", "SUMMARY", "DESCRIPTION"];

        expect(await run("rpm", "-qp", "--qf", tags.map((tag) => `%{${tag}}`).join("\n"), String(rpm))).toEqual([
            "Studio $HOME",
            maintainer,
            homepage,
            summary,
            description,
        ]);

        for (const query of ["requires", "recommends", "suggests", "provides", "conflicts", "obsoletes"]) {
            expect(await run("rpm", "-qp", `--${query}`, String(rpm))).toContain("cli-example($HOME)");
        }
    });

    it("writes the releases into the changelogs of a deb and an RPM", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                homepage: "https://gtkx.dev",
                license: "MIT",
                version: "1.1.0-beta.1",
                release: "2",
                epoch: 1,
                releases: [
                    { version: "1.0.0", date: "2026-12-20" },
                    {
                        version: "1.1.0-beta.1",
                        date: "2026-12-30",
                        urgency: "high",
                        notes: ["Timers continue after a restart.", "Alarms cost $0 in $HOME."],
                    },
                ],
                node: { source: "host", shouldStrip: false },
                deb: { packageName: "example-deb", compression: "none" },
                rpm: { compression: "zstd" },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        await invoke(["deploy", "--cwd", project.root, "--target", "deb,rpm"]);

        const [deb, rpm] = ["deb", "rpm"].map((packager) =>
            globSync(join(project.root, `build/out/*.${packager}`)).join(""),
        );

        const extracted = join(project.root, "extracted");
        await promisify(execFile)("dpkg-deb", ["--extract", String(deb), extracted]);
        const changelog = gunzipSync(readFileSync(join(extracted, "usr/share/doc/example-deb/changelog.Debian.gz")));

        expect(
            changelog
                .toString()
                .split("\n")
                .filter((line) => line.length > 0),
        ).toEqual([
            "example-deb (1:1.1.0~beta.1-2) unstable; urgency=high",
            "  * Timers continue after a restart.",
            "  * Alarms cost $0 in $HOME.",
            " -- GTKX <hello@gtkx.dev>  Wed, 30 Dec 2026 12:00:00 +0000",
            "example-deb (1.0.0) unstable; urgency=medium",
            "  * New release.",
            " -- GTKX <hello@gtkx.dev>  Sun, 20 Dec 2026 12:00:00 +0000",
        ]);

        const { stdout } = await promisify(execFile)("rpm", ["-qp", "--changelog", String(rpm)]);

        expect(stdout.split("\n").filter((line) => line.length > 0)).toEqual([
            "* Wed Dec 30 2026 GTKX <hello@gtkx.dev> - 1:1.1.0~beta.1-2",
            "- Timers continue after a restart.",
            "- Alarms cost $0 in $HOME.",
            "* Sun Dec 20 2026 GTKX <hello@gtkx.dev> - 1.0.0",
            "- New release.",
        ]);
    });

    it("installs the licenses of a deb and an RPM under the name of the package", async () => {
        const project = createNamedPackagesProject();
        await invoke(["deploy", "--cwd", project.root, "--target", "deb,rpm"]);

        const [deb, rpm] = ["deb", "rpm"].map((packager) =>
            globSync(join(project.root, `build/out/*.${packager}`)).join(""),
        );

        const extracted = join(project.root, "extracted");
        await promisify(execFile)("dpkg-deb", ["--extract", String(deb), extracted]);

        expect(filesBelow(join(extracted, "usr/share/doc"))).toEqual({
            "example-deb/changelog.Debian.gz": null,
            "example-deb/copyright": null,
        });

        const { stdout } = await promisify(execFile)("rpm", ["-qpl", String(rpm)]);

        expect(stdout.split("\n").filter((path) => path.startsWith("/usr/share/licenses/"))).toEqual([
            "/usr/share/licenses/example-rpm",
            "/usr/share/licenses/example-rpm/LICENSE",
            "/usr/share/licenses/example-rpm/THIRD-PARTY-NOTICES",
        ]);
    });

    it("installs a copyright file from extraFiles in place of the generated one, and the app still reads the notices", async () => {
        const copyright = "Copyright: 2026 Studio Example\n";

        const project = createNamedPackagesProject({
            extraFiles: { "share/doc/example-deb/copyright": "packaging/copyright" },
            rpm: {
                packageName: "example-rpm",
                compression: "zstd",
                extraFiles: { "/usr/share/licenses/example-rpm/LICENSE": "packaging/copyright" },
            },
        });

        project.write("packaging/copyright", copyright);
        await invoke(["deploy", "--cwd", project.root, "--target", "deb,rpm"]);
        const extracted = join(project.root, "extracted");
        const deb = globSync(join(project.root, "build/out/*.deb")).join("");
        await promisify(execFile)("dpkg-deb", ["--extract", deb, extracted]);
        expect(readFileSync(join(extracted, "usr/share/doc/example-deb/copyright"), "utf8")).toBe(copyright);
        const notices = await startInstalled(join(extracted, "usr/bin/cli-example"), project.root);
        expect(JSON.parse(notices)).toContain("lib/cli-example/bundle.mjs");
        expect(globSync(join(project.root, "build/out/*.rpm"))).toHaveLength(1);
    });

    it("requires a shared library with a $ in its name under that name in an RPM", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-addon-"));
        const addon = compileLinked(directory.path, "addon.node", ["lib$HOME.so.1"]);

        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                rpm: { compression: "zstd" },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        project.write("src/addon.node", readFileSync(addon));
        project.write("src/index.ts", 'import addon from "./addon.node?url"; process.stdout.write(addon);');
        await invoke(["deploy", "--cwd", project.root, "--target", "rpm"]);
        const [rpm] = globSync(join(project.root, "build/out/*.rpm"));
        const { stdout } = await promisify(execFile)("rpm", ["-qp", "--requires", String(rpm)]);
        expect(stdout.split("\n")).toContain("lib$HOME.so.1()(64bit)");
    });

    it("installs the links of an extraFiles directory in every package", async () => {
        const vendor = "lib/cli-example/vendor";

        using project = createProject({
            applicationIcon: "icons",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                homepage: "https://gtkx.dev",
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                extraFiles: { [vendor]: "vendor" },
                deb: { compression: "none", extraFiles: { "/opt/cli-example": "vendor" } },
                rpm: { compression: "zstd", extraFiles: { "/opt/cli-example": "vendor" } },
            },
        });

        using extracted = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-links-"));
        linkWorkspaceBindings(project.root);
        writeVendor(project);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");

        project.write(
            "icons/hicolor/scalable/apps/org.gtkx.example.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>',
        );

        const linkedIcon = "hicolor/scalable/apps/studio.svg";
        symlinkSync("org.gtkx.example.svg", join(project.root, "icons", linkedIcon));
        await invoke(["deploy", "--cwd", project.root, "--target", "appimage,deb,rpm"]);

        const [appimage, deb, rpm] = ["AppImage", "deb", "rpm"].map((extension) =>
            join(project.root, globSync(`build/out/*.${extension}`, { cwd: project.root }).join("")),
        );

        const run = promisify(execFile);
        await run(String(appimage), ["--appimage-extract"], { cwd: extracted.path });
        await run("dpkg-deb", ["--extract", String(deb), join(extracted.path, "deb")]);

        const { stdout } = await run("rpm", [
            "-qp",
            "--qf",
            String.raw`[%{FILEMODES:perms} %{FILENAMES} %{FILELINKTOS}\n]`,
            String(rpm),
        ]);

        const rpmFiles = (directory: string) =>
            Object.fromEntries(
                stdout
                    .split("\n")
                    .map((line) => line.split(" "))
                    .filter(([mode, path]) => mode?.startsWith("d") === false && path?.startsWith(`${directory}/`))
                    .map(([, path, target]) => [relative(directory, String(path)), target === "" ? null : target]),
            );

        for (const usr of ["squashfs-root/usr", "deb/usr"].map((path) => join(extracted.path, path))) {
            expect(filesBelow(join(usr, vendor))).toEqual(VENDORED_FILES);
            expect(readFileSync(join(usr, vendor, "docs/notes.txt"), "utf8")).toBe("notes\n");
            expect(existsSync(join(usr, "share/icons", linkedIcon))).toBe(true);
        }

        expect(filesBelow(join(extracted.path, "deb/opt/cli-example"))).toEqual(VENDORED_FILES);
        expect(rpmFiles(join("/usr", vendor))).toEqual(VENDORED_FILES);
        expect(rpmFiles("/opt/cli-example")).toEqual(VENDORED_FILES);
        expect(rpmFiles("/usr/share/icons")).toHaveProperty([linkedIcon]);
    });

    it("installs the links of an extraFiles directory in a source Flatpak", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the source Flatpak manifest",
                categories: ["Utility"],
                description: ["An example application used to exercise a Flathub source manifest."],
                developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                releases: [{ version: "1.0.0", date: "2026-12-26" }],
                contentRating: {},
                extraFiles: { "lib/cli-example/vendored files": "vendor" },
                flatpak: {
                    mode: "source",
                    source: { url: "https://example.org/cli-example.git", commit: "0".repeat(40) },
                },
            },
        });

        using prefix = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-prefix-"));
        linkWorkspaceBindings(project.root);
        writeVendor(project);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak"]);

        const { modules } = parse(
            readFileSync(join(project.root, "build", process.arch, "targets/flatpak/org.gtkx.example.yml"), "utf8"),
        ) as { modules: { "build-commands": string[] }[] };

        const commands = modules.at(-1)?.["build-commands"].filter((command) => command.includes("vendored files"));

        await promisify(execFile)("sh", ["-ec", String(commands?.join("\n"))], {
            cwd: project.root,
            env: { ...process.env, FLATPAK_DEST: prefix.path },
        });

        expect(filesBelow(join(prefix.path, "lib/cli-example/vendored files"))).toEqual(VENDORED_FILES);
    });

    it("replaces a link of an extraFiles directory with the file that a later entry installs there", async () => {
        const destination = "lib/cli-example/vendor";

        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                extraFiles: { [destination]: "vendor", [`${destination}/lib/libstudio.so`]: "shared/notes.txt" },
            },
        });

        linkWorkspaceBindings(project.root);
        writeVendor(project);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"]);
        const vendor = join(project.root, "build", process.arch, "stage", destination);
        expect(filesBelow(vendor)).toEqual({ ...VENDORED_FILES, "lib/libstudio.so": null });
        expect(readFileSync(join(vendor, "lib/libstudio.so"), "utf8")).toBe("notes\n");
        expect(readFileSync(join(vendor, "lib/libstudio.so.1"), "utf8")).toBe("library\n");
    });

    it.each([
        { name: "a file that does not exist", target: "libstudio.so.1" },
        { name: "itself", target: "libstudio.so" },
        { name: "neither a file nor a directory", target: "/dev/null" },
    ])("refuses an extraFiles directory with a link to $name", async ({ target }) => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                extraFiles: { "lib/cli-example/vendor": "vendor" },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        project.write("vendor/README", "Libraries\n");
        symlinkSync(target, join(project.root, "vendor/libstudio.so"));

        await expect(
            invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"]),
        ).rejects.toThrow();
    });

    it("prepares the package of every --target option and checks every --arch option", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        const deploy = ["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb", "--target=rpm"];
        await invoke(deploy);
        expect(readdirSync(join(project.root, "build", process.arch, "targets")).toSorted()).toEqual(["deb", "rpm"]);
        await expect(invoke([...deploy, "--arch", "unsupported", "--arch", process.arch])).rejects.toThrow();
    });

    it("refuses to package with --skip-build a dist/ built from another entry", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        project.write("src/report.ts", 'console.log("report");');
        const deploy = ["deploy", "--cwd", project.root, "--skip-build", "--print-manifests", "--target", "deb"];
        await invoke(["build", "--cwd", project.root, "src/report.ts"]);
        await expect(invoke(deploy)).rejects.toThrow();
        await invoke(["build", "--cwd", project.root]);
        await invoke(deploy);
    });

    it("starts the installed app without a compile cache when deploy.node.shouldUseCompileCache is false", async () => {
        using project = createCompileCacheProject({ shouldUseCompileCache: false });
        const { launcher } = await stageApp(project.root);
        expect(await startInstalled(launcher, project.root)).toBe("undefined");
    });

    it("replaces the compile cache of the earlier version when an updated app starts", async () => {
        using project = createCompileCacheProject();
        const { launcher } = await stageApp(project.root);
        const earlier = await startInstalled(launcher, project.root);
        expect(readdirSync(earlier)).not.toHaveLength(0);

        project.write(
            "package.json",
            JSON.stringify({ name: "cli-example", version: "1.1.0", type: "module", license: "MIT", dependencies: {} }),
        );

        await stageApp(project.root);
        const updated = await startInstalled(launcher, project.root);
        expect(existsSync(earlier)).toBe(false);
        expect(readdirSync(updated)).not.toHaveLength(0);
        expect(await startInstalled(launcher, project.root)).toBe(updated);
    });

    it("lets an app read its third-party notices in dist/ and wherever its package keeps them", async () => {
        const project = createNamedPackagesProject();
        using cacheHome = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-notices-"));
        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "appimage,deb,flatpak,rpm"]);
        const built = await promisify(execFile)(process.execPath, [join(project.root, "dist/bundle.mjs")]);
        expect(JSON.parse(built.stdout)).toBe(readFileSync(join(project.root, "dist/BUNDLED-NOTICES"), "utf8"));
        const build = join(project.root, "build", process.arch);
        const prefix = join(build, "stage");

        const noticesFiles = {
            appimage: "share/licenses/cli-example/THIRD-PARTY-NOTICES",
            deb: "share/doc/example-deb/copyright",
            flatpak: "share/licenses/cli-example/THIRD-PARTY-NOTICES",
            rpm: "share/licenses/example-rpm/THIRD-PARTY-NOTICES",
        };

        for (const [target, file] of Object.entries(noticesFiles)) {
            cpSync(join(build, "overlay", target), prefix, { recursive: true, verbatimSymlinks: true });
            const installed = await startInstalled(join(prefix, "bin/cli-example"), cacheHome.path);
            expect(JSON.parse(installed)).toBe(readFileSync(join(prefix, file), "utf8"));
            rmSync(join(prefix, dirname(file)), { recursive: true });
            rmSync(join(prefix, "lib/cli-example/BUNDLED-NOTICES"), { force: true });
        }
    });

    it("starts an updated app through its new launcher when it relaunches, with the variables that the app changed", async () => {
        const createVersion = (deploy: Record<string, unknown>) => {
            const project = createHelperProject({}, { node: { source: "host", shouldStrip: false }, ...deploy });
            linkWorkspaceBindings(project.root);

            project.write(
                "src/index.ts",
                `import { relaunch } from "@gtkx/react";
                import { execFileSync } from "node:child_process";
                import { once } from "node:events";
                import { join } from "node:path";
                const { API_SERVER, LANGUAGE, THEME } = process.env;
                process.stdout.write(JSON.stringify([API_SERVER, LANGUAGE, THEME, process.execArgv, process.argv.slice(2)]) + "\\n");

                if (process.argv[2] === "first") {
                    await once(process.stdin, "data");
                    process.stdin.destroy();
                    process.env.LANGUAGE = "it";
                    delete process.env.THEME;
                    process.argv.splice(2, 1);
                    relaunch();
                } else if (process.argv[2] === "second") {
                    process.argv.splice(2);
                    relaunch();
                } else if (process.argv[2] === undefined) {
                    const launcher = join(import.meta.dirname, "../../../bin/cli-example");
                    execFileSync(launcher, ["other"], { stdio: "inherit" });
                }`,
            );

            return project;
        };

        const installed = createVersion({ launcherEnv: { LANGUAGE: "en", THEME: "light" } });

        const update = createVersion({
            launcherEnv: { API_SERVER: "https://api.example.com", LANGUAGE: "fr", THEME: "dark" },
            nodeFlags: ["--max-old-space-size=512"],
        });

        onTestFinished(await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" })));
        const { launcher } = await stageApp(installed.root);
        const updated = dirname(dirname((await stageApp(update.root)).launcher));
        const app = spawn(launcher, ["first", "second"], { env: { ...process.env, XDG_CACHE_HOME: installed.root } });
        const output = text(app.stdout);
        await once(app.stdout, "readable");
        const stage = dirname(dirname(launcher));
        rmSync(stage, { recursive: true });
        cpSync(updated, stage, { recursive: true });
        app.stdin.write("relaunch\n");
        const flags = ["--max-old-space-size=512"];

        expect(
            (await output)
                .trimEnd()
                .split("\n")
                .map((line) => JSON.parse(line) as unknown),
        ).toEqual([
            [null, "en", "light", [], ["first", "second"]],
            ["https://api.example.com", "it", null, flags, ["second"]],
            ["https://api.example.com", "it", null, flags, []],
            ["https://api.example.com", "fr", "dark", flags, ["other"]],
        ]);
    });

    it("starts an AppImage without a compile cache, since its files have a new path on every start", async () => {
        using project = createCompileCacheProject();
        const { appRun } = await stageApp(project.root);
        expect(await startInstalled(appRun, project.root)).toBe("undefined");
    });

    it("starts the program of an AppImage that the link to it is named after", async () => {
        const project = createHelperProject(
            {},
            {
                node: { source: "host", shouldStrip: false },
                extraFiles: { "bin/cli-example-report": { source: "packaging/report", mode: "0755" } },
            },
        );

        linkWorkspaceBindings(project.root);
        project.write("src/index.ts", 'process.stdout.write(["app", ...process.argv.slice(2)].join(" "));');
        project.write("packaging/report", '#!/bin/sh\necho report "$@"\n');
        const { appRun } = await stageApp(project.root);

        const startAs = (name: string): string =>
            execFileSync("sh", [appRun, "--all"], { encoding: "utf8", env: { ...process.env, ARGV0: name } }).trim();

        expect(startAs("/home/ada/bin/cli-example-report")).toBe("report --all");
        expect(startAs("./CLI_Example-1.0.0-x86_64.AppImage")).toBe("app --all");
        expect(startAs("")).toBe("app --all");
    });

    it("names a prerelease AppImage and its update file as GitHub Releases stores them", async () => {
        const project = createHelperProject(
            {},
            {
                name: "CLI Example (Beta)",
                version: "1.0.0-beta-2.1",
                node: { source: "host", shouldStrip: false },
                appimage: { updateInformation: "gh-releases-zsync|example|example|latest-pre|*.AppImage.zsync" },
            },
        );

        linkWorkspaceBindings(project.root);
        await invoke(["deploy", "--cwd", project.root, "--target", "appimage"]);
        const output = join(project.root, "build/out");
        const name = `cli-example-1.0.0-beta-2.1-${process.arch === "arm64" ? "aarch64" : "x86_64"}.AppImage`;
        expect(readdirSync(output).toSorted()).toEqual([name, `${name}.zsync`]);
        const update = readFileSync(join(output, `${name}.zsync`), "latin1").split("\n\n", 1)[0];
        expect(update?.split("\n")).toEqual(expect.arrayContaining([`Filename: ${name}`, `URL: ${name}`]));
    });

    it("refuses an AppImage and a Flatpak without a category before it builds", async () => {
        const project = createHelperProject(
            {},
            { categories: undefined, node: { source: "host", shouldStrip: false } },
        );

        linkWorkspaceBindings(project.root);

        const preview = (target: string) =>
            invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", target]);

        await expect(preview("appimage")).rejects.toThrow();
        await expect(preview("deb,flatpak")).rejects.toThrow();
        expect(existsSync(join(project.root, "dist"))).toBe(false);
        await preview("deb,rpm");
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");
        const entry = '"desktopEntry":{"Categories":"Utility;"}';
        project.write("gtkx.config.ts", config.replace('"license":"MIT"', `"license":"MIT",${entry}`));
        await preview("appimage,flatpak");
    });

    it("keeps the modules that flatpak-builder built for the next deployment", async () => {
        using tools = mkdtempDisposableSync(join(tmpdir(), "gtkx-flatpak-tools-"));
        const report = join(tools.path, "report");

        stubFlatpak(
            tools.path,
            `import { appendFileSync, existsSync, mkdirSync } from "node:fs";
            const state = process.argv.find((arg) => arg.startsWith("--state-dir=")).slice("--state-dir=".length);
            appendFileSync(${JSON.stringify(report)}, existsSync(state) ? "cached\\n" : "built\\n");
            mkdirSync(state, { recursive: true });`,
        );

        vi.stubEnv("PATH", `${tools.path}:${process.env.PATH ?? ""}`);

        onTestFinished(() => {
            vi.unstubAllEnvs();
        });

        const project = createHelperProject({}, { node: { source: "host", shouldStrip: false } });
        linkWorkspaceBindings(project.root);
        await invoke(["deploy", "--cwd", project.root, "--target", "flatpak"]);
        await invoke(["deploy", "--cwd", project.root, "--target", "flatpak", "--skip-build"]);
        expect(readFileSync(report, "utf8")).toBe("built\ncached\n");
    });

    it("reserves .gtkx, where it stages the previous output, from the deploy output directory", async () => {
        const deploy = {
            name: "CLI Example",
            summary: "Exercises the deployment command",
            categories: ["Utility"],
            description: ["An example application used to exercise real deployment output."],
            developer: { name: "GTKX", email: "hello@gtkx.dev" },
            license: "MIT",
            node: { source: "host", shouldStrip: false },
        };

        using project = createProject({ applicationIcon: "icon.svg", deploy });
        using configured = createProject({ applicationIcon: "icon.svg", deploy: { ...deploy, outDir: ".gtkx" } });

        for (const created of [project, configured]) {
            linkWorkspaceBindings(created.root);
            created.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
            created.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
            await invoke(["build", "--cwd", created.root]);
        }

        const preview = (root: string, ...args: string[]) =>
            invoke(["deploy", "--cwd", root, "--skip-build", "--print-manifests", "--target", "deb", ...args]);

        await expect(preview(project.root, "--out", ".gtkx")).rejects.toThrow();
        await expect(preview(project.root, "--out", ".gtkx/packages")).rejects.toThrow();
        await expect(preview(configured.root)).rejects.toThrow();
        await preview(project.root, "--out", "packages");
        await preview(configured.root, "--out", "packages");
    });

    it.skipIf(process.getuid?.() === 0)(
        "deploys again into an output directory that a failed deployment could not remove",
        async () => {
            using project = createProject({
                applicationIcon: "icon.svg",
                deploy: {
                    name: "CLI Example",
                    summary: "Exercises the deployment command",
                    categories: ["Utility"],
                    description: ["An example application used to exercise real deployment output."],
                    developer: { name: "GTKX", email: "hello@gtkx.dev" },
                    homepage: "https://gtkx.dev",
                    license: "MIT",
                    node: { source: "host", shouldStrip: false },
                    tools: { nfpm: "tools/nfpm.mjs" },
                },
            });

            linkWorkspaceBindings(project.root);
            const locked = join(project.root, "build", "locked");

            const writeTool = (source: string): void => {
                project.write("tools/nfpm.mjs", `#!${process.execPath}\nimport * as fs from "node:fs";\n${source}`);
                chmodSync(join(project.root, "tools/nfpm.mjs"), 0o755);
            };

            const deploy = (): Promise<string> => invoke(["deploy", "--cwd", project.root, "--target", "deb"]);
            project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
            project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

            writeTool(
                `fs.mkdirSync(${JSON.stringify(locked)});
                fs.writeFileSync(${JSON.stringify(join(locked, "file"))}, "");
                fs.chmodSync(${JSON.stringify(locked)}, 0o555);
                process.exit(1);`,
            );

            await expect(deploy()).rejects.toThrow();
            expect(existsSync(locked)).toBe(true);
            expect(globSync(".gtkx/output-*", { cwd: project.root })).toEqual([]);
            chmodSync(locked, 0o755);
            writeTool('fs.writeFileSync(process.argv[process.argv.indexOf("--target") + 1], "package");');
            await deploy();
            expect(existsSync(locked)).toBe(false);
            expect(readdirSync(join(project.root, "build/out"))).toHaveLength(1);
        },
    );

    it.each([
        { name: "on its own", launcherEnv: {} },
        { name: "beside libraries of the app", launcherEnv: { LD_LIBRARY_PATH: "$ORIGIN" } },
    ])("includes the libatomic that Node.js loads in an AppImage, $name", async ({ launcherEnv }) => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                node: { source: "host", shouldStrip: false },
                launcherEnv,
            },
        });

        linkWorkspaceBindings(project.root);
        using extracted = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-appimage-"));
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

        project.write(
            "src/index.ts",
            `import { readFileSync } from "node:fs";
            const [libatomic] = /\\S+\\/libatomic\\.so\\S*/.exec(readFileSync("/proc/self/maps", "utf8")) ?? [];
            process.stdout.write(String(libatomic));`,
        );

        await invoke(["deploy", "--cwd", project.root, "--target", "appimage"]);
        const [image] = globSync("build/out/*.AppImage", { cwd: project.root });
        const run = promisify(execFile);
        await run(join(project.root, String(image)), ["--appimage-extract"], { cwd: extracted.path });
        const appDir = join(extracted.path, "squashfs-root");

        const { stdout } = await run(join(appDir, "AppRun"), [], {
            env: { ...process.env, XDG_CACHE_HOME: extracted.path },
            timeout: 30_000,
        });

        expect(stdout).toBe(join(appDir, "usr/lib/cli-example/libatomic.so.1"));

        expect(readFileSync(join(appDir, "usr/share/licenses/cli-example/THIRD-PARTY-NOTICES"), "utf8")).toContain(
            "Files: lib/cli-example/libatomic.so.1\n",
        );
    });

    it("previews the manifest of the package that it builds", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                node: { source: "host", shouldStrip: false },
                tools: { nfpm: "tools/nfpm.mjs" },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

        project.write(
            "tools/nfpm.mjs",
            `#!${process.execPath}
            import { writeFileSync } from "node:fs";
            writeFileSync(process.argv[process.argv.indexOf("--target") + 1], "package");`,
        );

        chmodSync(join(project.root, "tools/nfpm.mjs"), 0o755);
        const manifest = () => readFileSync(join(project.root, "build", process.arch, "targets/deb/nfpm.yaml"), "utf8");
        await invoke(["deploy", "--cwd", project.root, "--target", "deb", "--print-manifests"]);
        const preview = manifest();
        await invoke(["deploy", "--cwd", project.root, "--target", "deb", "--skip-build"]);
        expect(preview).toBe(manifest());
    });

    it("requires the shared libraries of a binding store that the project reuses", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        const output = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"]);
        const path = join(project.root, "build", process.arch, "targets/rpm/nfpm.yaml");
        const { depends } = parse(readFileSync(path, "utf8")) as { depends: string[] };
        expect(depends).toContain("libgtksourceview-5.so.0()(64bit)");
        expect(output).toContain("GtkSource-5 (libgtksourceview-5.so.0)");
    });

    it("requires the shared libraries of a pnpm workspace's app, whose bindings are at the workspace root", async () => {
        using workspace = createPnpmWorkspace({
            editor: {
                applicationId: "org.gtkx.editor",
                applicationIcon: "icon.svg",
                codegen: true,
                libraries: ["GtkSource-5"],
                deploy: {
                    name: "Editor",
                    summary: "Exercises the deployment command",
                    categories: ["Utility"],
                    description: ["An example application used to exercise real deployment output."],
                    developer: { name: "GTKX", email: "hello@gtkx.dev" },
                    license: "MIT",
                    node: { source: "host", shouldStrip: false },
                },
            },
        });

        const app = join(workspace.root, "apps/editor");
        workspace.write("apps/editor/LICENSE", "MIT License\nCopyright GTKX\n");
        workspace.write("apps/editor/icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        workspace.write("apps/editor/src/index.ts", 'process.stdout.write("hello from the editor");');
        await invoke(["deploy", "--cwd", app, "--print-manifests", "--target", "rpm"]);
        const manifest = readFileSync(join(app, "build", process.arch, "targets/rpm/nfpm.yaml"), "utf8");
        const { depends } = parse(manifest) as { depends: string[] };
        expect(depends).toContain("libgtksourceview-5.so.0()(64bit)");
    });

    it("stops before it builds when the bindings do not record the libraries they load", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
            },
        });

        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        const deploy = () => invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"]);
        await expect(deploy()).rejects.toThrow();
        project.write("node_modules/@gtkx/gi/package.json", JSON.stringify({ name: "@gtkx/gi", version: "1.0.0" }));
        await expect(deploy()).rejects.toThrow();
        expect(existsSync(join(project.root, "dist"))).toBe(false);
    });

    it("requires the shared libraries of configured GIR libraries in system packages", async () => {
        const deploy = {
            name: "CLI Example",
            summary: "Exercises the deployment command",
            categories: ["Utility"],
            description: ["An example application used to exercise real deployment output."],
            developer: { name: "GTKX", email: "hello@gtkx.dev" },
            license: "MIT",
            node: { source: "host", shouldStrip: false },
        };

        const config = { codegen: true, applicationIcon: "icon.svg", libraries: ["GtkSource-5"] };
        using project = createProject({ ...config, deploy });
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
        );

        const depends = (packager: string) =>
            (
                parse(
                    readFileSync(join(project.root, "build", process.arch, "targets", packager, "nfpm.yaml"), "utf8"),
                ) as {
                    depends: string[];
                }
            ).depends;

        const output = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"]);

        expect(depends("rpm")).toEqual(
            expect.arrayContaining([
                "libgtk-4.so.1()(64bit)",
                "libadwaita-1.so.0()(64bit)",
                "libgtksourceview-5.so.0()(64bit)",
            ]),
        );

        expect(output).toContain("GtkSource-5 (libgtksourceview-5.so.0)");
        expect(output).toContain("`deploy.depends.deb`");

        project.write(
            "gtkx.config.ts",
            `export default ${JSON.stringify({
                applicationId: "org.gtkx.example",
                agents: { reference: false, rules: false },
                ...config,
                deploy: { ...deploy, depends: { deb: ["libgtksourceview-5-0"] } },
            })};`,
        );

        const covered = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"]);
        expect(depends("deb")).toContain("libgtksourceview-5-0");
        expect(covered).not.toContain("`deploy.depends.deb`");
    });

    it("reports the library minimums a deb or RPM package cannot include", async () => {
        const deploy = {
            name: "CLI Example",
            summary: "Exercises the deployment command",
            categories: ["Utility"],
            description: ["An example application used to exercise real deployment output."],
            developer: { name: "GTKX", email: "hello@gtkx.dev" },
            license: "MIT",
            node: { source: "host", shouldStrip: false },
            minimumLibraryVersions: { "Gtk-4.0": "4.20", "GtkSource-5": "5.14" },
        };

        const config = { codegen: true, applicationIcon: "icon.svg", libraries: ["GtkSource-5"] };
        using project = createProject({ ...config, deploy });
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
        );

        const depends = (packager: string) =>
            (
                parse(
                    readFileSync(join(project.root, "build", process.arch, "targets", packager, "nfpm.yaml"), "utf8"),
                ) as {
                    depends: string[];
                }
            ).depends;

        const output = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"]);
        expect(depends("rpm")).toContain("gtk4 >= 4.20");
        expect(depends("deb")).toContain("libgtk-4-1 (>= 4.20)");
        expect(output).toContain("GtkSource-5 >= 5.14");
        expect(output).not.toContain("Gtk-4.0 >= 4.20");

        project.write(
            "gtkx.config.ts",
            `export default ${JSON.stringify({
                applicationId: "org.gtkx.example",
                agents: { reference: false, rules: false },
                ...config,
                deploy: {
                    ...deploy,
                    depends: { deb: ["libgtksourceview-5-0 (>= 5.14)"], rpm: ["gtksourceview5 >= 5.14"] },
                },
            })};`,
        );

        const covered = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"]);
        expect(depends("deb")).toContain("libgtksourceview-5-0 (>= 5.14)");
        expect(depends("rpm")).toContain("gtksourceview5 >= 5.14");
        expect(covered).not.toContain("GtkSource-5 >= 5.14");
    });

    it("packages the downloaded Glitter of each architecture and depends on what its release lists", async () => {
        const libraries = ["GtkSource-5", "Shumate-1.0", "Vte-3.91"];

        using project = createProject({
            codegen: true,
            applicationIcon: "icon.svg",
            libraries: ["Shumate-1.0", "Speller-1.0", "Vte-3.91"],
            girPath: ["gir"],
            future: { v3UseGlitter: true },
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                minimumLibraryVersions: { "Gtk-4.0": "4.20" },
                extraFiles: { "lib/cli-example/libstudio-window.so.1": "libstudio-window.so.1" },
                relations: { recommends: { deb: ["cli-example-data"], rpm: ["cli-example-data"] } },
            },
        });

        writeGir(project, "Speller", "libglib-2.0.so.0", { name: "GtkSource", version: "5" });
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

        const releases = {
            arm64: await downloadGlitter("arm64", libraries),
            x64: await downloadGlitter("x64", libraries),
        };

        installAddons(project.root, {
            arm64: join(releases.arm64, "glitter.node"),
            x64: join(releases.x64, "glitter.node"),
        });

        compileLinked(project.root, "libstudio-window.so.1", ["libX11.so.6"]);
        const deploy = ["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"];
        expect(await invoke([...deploy, "--arch", "x64,arm64"])).not.toContain("libX11.so.6");

        for (const [arch, release] of Object.entries(releases)) {
            const build = join(project.root, "build", arch);
            const staged = join(build, "stage/lib/cli-example/glitter");

            const executables = (dir: string) =>
                readdirSync(dir, { recursive: true, encoding: "utf8" })
                    .toSorted()
                    .map((path) => [path, (statSync(join(dir, path)).mode & 0o111) !== 0]);

            expect(executables(staged)).toEqual(
                executables(release).filter(([path]) => !/^(?:share\/gir|lib\/girepository)-1\.0/.test(String(path))),
            );

            const machines = (dir: string) =>
                [
                    "glitter.node",
                    "lib/libgtk-4.so.1",
                    "lib/libgtksourceview-5.so.0",
                    "lib/libshumate-1.0.so.1",
                    "lib/libvte-2.91-gtk4.so.0",
                ].map((library) => readElfInfo(join(dir, library)).machine);

            expect(machines(staged)).toEqual(machines(release));

            const readRelations = (name: string) =>
                JSON.parse(readFileSync(join(release, name), "utf8")) as Record<
                    string,
                    { depends: string[]; recommends: string[] }
                >;

            const listed = [
                "depends.json",
                "depends-gtksourceview.json",
                "depends-libshumate.json",
                "depends-vte.json",
            ].map(readRelations);

            const glibc = readElfInfo(join(build, "stage/lib/cli-example/node")).glibcMinimum;
            const glibcRelations = { deb: `libc6 (>= ${glibc})`, rpm: `glibc >= ${glibc}` };

            for (const packager of ["deb", "rpm"] as const) {
                const manifest = parse(readFileSync(join(build, "targets", packager, "nfpm.yaml"), "utf8")) as {
                    depends: string[];
                    recommends: string[];
                    contents: { dst: string; file_info: { mode: number } }[];
                };

                expect(manifest.depends).toEqual(
                    expect.arrayContaining(listed.flatMap((relations) => relations[packager]?.depends ?? [])),
                );

                expect(manifest.depends).toContain(glibcRelations[packager]);

                expect(manifest.recommends.toSorted()).toEqual(
                    [
                        ...listed.flatMap((relations) => relations[packager]?.recommends ?? []),
                        "cli-example-data",
                    ].toSorted(),
                );

                expect(
                    manifest.depends.filter((entry) =>
                        /gtk-?4|adwaita-1|^libadwaita|gst|gtksource|shumate|vte/.test(entry),
                    ),
                ).toEqual([]);

                expect(
                    manifest.contents.find((content) => content.dst.endsWith("/gio-launch-desktop"))?.file_info.mode,
                ).toBe(0o755);
            }

            const notices = "overlay/rpm/share/licenses/cli-example/THIRD-PARTY-NOTICES";

            for (const notice of ["NOTICE", "NOTICE-gtksourceview", "NOTICE-libshumate", "NOTICE-vte"]) {
                expect(readFileSync(join(build, notices), "utf8")).toContain(
                    readFileSync(join(release, notice), "utf8").trimEnd(),
                );
            }
        }
    });

    it("packages the installed release of Glitter for another architecture from a registry behind a proxy", async () => {
        using cache = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-cache-"));
        using packed = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-packed-"));
        const project = createHelperProject({ codegen: true, glitter: true }, {});
        const own = compileLinked(project.root, "own.node", []);
        const foreign = compileLinked(project.root, "foreign.node", []);
        retarget(foreign);
        installAddons(project.root, { [process.arch]: own, [FOREIGN_ARCH]: foreign });
        const glitter = realpathSync(join(project.root, "node_modules/@gtkx/glitter"));
        const { version } = JSON.parse(readFileSync(join(glitter, "package.json"), "utf8")) as { version: string };

        const requests = await serveRegistryThroughProxy(
            `@gtkx/glitter-linux-${FOREIGN_ARCH}-gnu`,
            version,
            packForeignGlitter(join(glitter, `../glitter-linux-${process.arch}-gnu/base`), packed.path),
        );

        await invoke(["codegen", "--cwd", project.root]);
        mkdirSync(join(cache.path, "gtkx"));
        symlinkSync(cacheDir(["node"]), join(cache.path, "gtkx/node"), "dir");
        vi.stubEnv("XDG_CACHE_HOME", cache.path);

        const deploy = () =>
            invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb", "--arch", FOREIGN_ARCH]);

        await deploy();
        const build = join(project.root, "build", FOREIGN_ARCH);
        const { depends } = parse(readFileSync(join(build, "targets/deb/nfpm.yaml"), "utf8")) as { depends: string[] };
        expect(depends).toContain("libforeign1");

        expect(readElfInfo(join(build, "stage/lib/cli-example/glitter/lib/libgtk-4.so.1")).machine).toBe(
            ELF_MACHINES[FOREIGN_ARCH],
        );

        expect(requests).toHaveLength(2);
        await deploy();
        expect(requests).toHaveLength(2);
    });

    it("holds Glitter once for an app and its helper command, which loads the app's copy", async () => {
        const { build } = await deployHelperCommand();

        const { contents } = parse(readFileSync(join(build, "targets/rpm/nfpm.yaml"), "utf8")) as {
            contents: { src?: string; dst: string; type?: string }[];
        };

        const { stdout } = await promisify(execFile)(join(build, "stage/lib/cli-example/node"), [
            join(build, "stage/lib/cli-example-report/bundle.mjs"),
        ]);

        const loaded = stdout.match(/\/.*\/libgtk-4\.so\.1$/m)?.[0];
        expect(loaded).toBe(realpathSync(join(build, "stage/lib/cli-example/glitter/lib/libgtk-4.so.1")));

        expect(
            contents.filter(({ dst, type }) => type !== "dir" && /\/cli-example-(?:audit|report)\/glitter\//.test(dst)),
        ).toEqual([
            {
                src: "../../cli-example/glitter/glitter.node",
                dst: "/usr/lib/cli-example-report/glitter/glitter.node",
                type: "symlink",
            },
            {
                src: "../../../../../cli-example/glitter/share/glib-2.0/schemas/gschemas.compiled",
                dst: "/usr/lib/cli-example-report/glitter/share/glib-2.0/schemas/gschemas.compiled",
                type: "symlink",
            },
            {
                src: "../../../usr/lib/cli-example/glitter/glitter.node",
                dst: "/opt/cli-example-audit/glitter/glitter.node",
                type: "symlink",
            },
            {
                src: "../../../../../../usr/lib/cli-example/glitter/share/glib-2.0/schemas/gschemas.compiled",
                dst: "/opt/cli-example-audit/glitter/share/glib-2.0/schemas/gschemas.compiled",
                type: "symlink",
            },
        ]);
    });

    it("reads the settings schemas of the app's Glitter in the app and its helper command, and warns about none", async () => {
        const id = "org.gtk.gtk4.Settings.FileChooser";

        const project = createHelperProject(
            { glitter: true, settingsSchemas: [id] },
            { node: { source: "host", shouldStrip: false }, extraFiles: { "lib/cli-example-report": "dist-report" } },
        );

        linkWorkspaceBindings(project.root);

        for (const entry of ["src/index.ts", "src/report.ts"]) {
            project.write(
                entry,
                `import { readSetting } from "@gtkx/react/settings";
                import fileChooser from "gsettings:${id}";
                process.stdout.write(String(readSetting(fileChooser, "sort-directories-first")));`,
            );
        }

        await invoke(["build", "src/report.ts", "--cwd", project.root, "--out", "dist-report"]);
        const output = await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"]);
        expect(output).not.toContain(id);

        for (const command of ["cli-example", "cli-example-report"]) {
            const bundle = join(project.root, "build", process.arch, "stage/lib", command, "bundle.mjs");

            const { stdout } = await promisify(execFile)(process.execPath, [bundle], {
                env: { ...process.env, GSETTINGS_BACKEND: "memory", XDG_DATA_DIRS: join(project.root, "share") },
                timeout: 30_000,
            });

            expect(stdout).toBe("true");
        }
    });

    it("keeps the app's own copy of Glitter where a helper command's is installed over it", async () => {
        const project = createHelperProject(
            { glitter: true },
            {
                node: { source: "host", shouldStrip: false },
                extraFiles: { "lib/cli-example/glitter": "dist-report/glitter" },
            },
        );

        linkWorkspaceBindings(project.root);
        await invoke(["build", "src/report.ts", "--cwd", project.root, "--out", "dist-report"]);
        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"]);
        const loader = join(project.root, "build", process.arch, "stage/lib/cli-example/glitter/glitter.node");
        expect(statSync(loader).isFile()).toBe(true);
    });

    it("requires nothing more for a helper command's own copy of Glitter", async () => {
        const { build, output } = await deployHelperCommand(["libshumate-1.0.so.1"]);
        const { depends } = parse(readFileSync(join(build, "targets/rpm/nfpm.yaml"), "utf8")) as { depends: string[] };
        expect(existsSync(join(build, "stage/lib/cli-example-report/glitter/lib/libgtk-4.so.1"))).toBe(true);
        expect(depends.filter((entry) => /gst|studio/.test(entry))).toEqual(["libstudio-usb.so.1()(64bit)"]);
        expect(output).toContain("lib/cli-example-report/libstudio-report.so.1 (libstudio-usb.so.1)");
        expect(output).not.toContain("lib/cli-example-report/glitter");
    });

    it.each([
        { holder: "the app", glitterLibraries: [], reports: [], audits: [] },
        {
            holder: "the app and a helper command",
            glitterLibraries: ["libshumate-1.0.so.1"],
            reports: ["lib/cli-example-report/glitter/*"],
            audits: ["/opt/cli-example-audit/glitter/*"],
        },
    ])("names the Glitter of $holder in each package's notices", async ({ glitterLibraries, reports, audits }) => {
        const { build } = await deployHelperCommand(glitterLibraries);

        const copies = (notices: string) =>
            (readFileSync(join(build, "overlay", notices), "utf8").match(/^Files: .*\/glitter\/\*$/gm) ?? [])
                .flatMap((line) => line.slice("Files: ".length).split(", "))
                .toSorted();

        const everywhere = [...reports, "lib/cli-example/glitter/*"];
        expect(copies("deb/share/doc/cli-example/copyright")).toEqual(everywhere);
        expect(copies("rpm/share/licenses/cli-example/THIRD-PARTY-NOTICES")).toEqual([...audits, ...everywhere]);
        expect(copies("appimage/share/licenses/cli-example/THIRD-PARTY-NOTICES")).toEqual(everywhere);
        expect(copies("flatpak/share/licenses/cli-example/THIRD-PARTY-NOTICES")).toEqual(everywhere);
    });

    it("leaves the GIR files and typelibs of Glitter out of a helper command's copy as out of the app's", async () => {
        const { root, build } = await deployHelperCommand(["libshumate-1.0.so.1"]);
        const filesIn = (directory: string) => readdirSync(directory, { recursive: true, encoding: "utf8" });
        const introspection = (paths: string[]) => paths.filter((path) => /\.(?:gir|typelib)$/.test(path));

        const { contents } = parse(readFileSync(join(build, "targets/rpm/nfpm.yaml"), "utf8")) as {
            contents: { dst: string }[];
        };

        expect(introspection(filesIn(join(root, "dist-report")))).not.toEqual([]);

        expect(filesIn(join(build, "stage/lib/cli-example-report/glitter")).toSorted()).toEqual(
            [...filesIn(join(build, "stage/lib/cli-example/glitter")), "lib/libshumate-1.0.so.1"].toSorted(),
        );

        expect(introspection(contents.map((content) => content.dst))).toEqual([]);
    });

    it("packages a helper command's addon for the architecture of the package", async () => {
        const binariesIn = await deployHelpers({});
        const addon = [["gtkx.node", ELF_MACHINES[FOREIGN_ARCH]]];
        expect(binariesIn("stage/lib/cli-example-helpers/report")).toEqual(addon);
        expect(binariesIn("overlay/deb/opt/cli-example-report")).toEqual(addon);
    });

    it("packages Glitter for the architecture of the package, but a helper command's own library as it is", async () => {
        const binariesIn = await deployHelpers({ v3UseGlitter: true }, (helpers) => {
            compileLinked(join(helpers, "report"), "libstudio-report.so.1", []);
            mkdirSync(join(helpers, "audit"));
            symlinkSync("../report/glitter", join(helpers, "audit/glitter"));
            symlinkSync("../report/gtkx.node", join(helpers, "audit/gtkx.node"));
        });

        const app = binariesIn("stage/lib/cli-example").filter(([path]) => path !== "node");
        const loader = ["glitter/glitter.node", ELF_MACHINES[FOREIGN_ARCH]];
        const addon = ["gtkx.node", ELF_MACHINES[FOREIGN_ARCH]];
        const library = ["libstudio-report.so.1", readElfInfo(process.execPath).machine];

        expect(app.map(([path]) => path)).toEqual(
            expect.arrayContaining(["glitter/glitter.node", "glitter/lib/libgtk-4.so.1", "gtkx.node"]),
        );

        expect(app.filter(([, machine]) => machine !== ELF_MACHINES[FOREIGN_ARCH])).toEqual([]);
        expect(binariesIn("stage/lib/cli-example-helpers/audit")).toEqual([loader, addon]);
        expect(binariesIn("stage/lib/cli-example-helpers/report")).toEqual([loader, addon, library]);
        expect(binariesIn("overlay/deb/opt/cli-example-report")).toEqual([addon, library]);
    });

    it.each([
        { binary: "gtkx.node", deploy: { extraFiles: { "lib/cli-example-report": "dist-report" } } },
        { binary: "glitter/glitter.node", deploy: { extraFiles: { "lib/cli-example-report": "dist-report" } } },
        { binary: "gtkx.node", deploy: { deb: { extraFiles: { "/opt/cli-example-report": "dist-report" } } } },
    ])("refuses to package the $binary of a helper command built for another architecture", async (helper) => {
        const project = createHelperProject({}, { node: { source: "host", shouldStrip: false }, ...helper.deploy });
        linkWorkspaceBindings(project.root);
        const binary = join(project.root, "dist-report", helper.binary);
        mkdirSync(dirname(binary), { recursive: true });
        compileLinked(dirname(binary), basename(binary), []);
        const deploy = ["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"];
        await invoke(deploy);
        retarget(binary);
        await expect(invoke(deploy)).rejects.toThrow();
    });

    it("requires a library named by a path in a system library directory by the soname its file declares", async () => {
        const depends = await packageDepends({
            Path: installedLibrary("libgio-2.0.so.0"),
            Mixed: `${installedLibrary("libgmodule-2.0.so.0")},libstudio-internal.so.1`,
        });

        expect(depends.rpm).toEqual(
            expect.arrayContaining(["libgio-2.0.so.0()(64bit)", "libgmodule-2.0.so.0()(64bit)"]),
        );

        expect(depends.rpm.filter((entry) => entry.includes("/"))).toEqual([]);
        expect(depends.deb.filter((entry) => entry.includes(".so") || entry.includes("/"))).toEqual([]);
    });

    it("requires no package for a library named by a path that is missing or outside the system library directories", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-library-"));
        const local = join(directory.path, "libgtkx-local.so.1");
        copyFileSync(installedLibrary("libgio-2.0.so.0"), local);

        const depends = await packageDepends({
            Absent: join(dirname(installedLibrary("libglib-2.0.so.0")), "libgtkx-absent.so.0"),
            Local: local,
        });

        expect(depends.rpm.filter((entry) => entry.includes("/") || entry.includes("gtkx"))).toEqual([]);
        expect(depends.rpm).not.toContain("libgio-2.0.so.0()(64bit)");
        expect(depends.deb.filter((entry) => entry.includes(".so") || entry.includes("/"))).toEqual([]);
    });

    it("requires every shared library of a namespace, and warns only about those GTK's packages lack", async () => {
        const { rpm, output } = await packageDepends({
            Unix: "libgio-2.0.so.0",
            Wayland: "libgtk-4.so.1",
            Document: "libstudio-document.so.8,libstudio-viewer.so.2",
        });

        expect(rpm).toEqual(
            expect.arrayContaining([
                "libgio-2.0.so.0()(64bit)",
                "libgtk-4.so.1()(64bit)",
                "libstudio-document.so.8()(64bit)",
                "libstudio-viewer.so.2()(64bit)",
            ]),
        );

        expect(output).toContain("libstudio-document.so.8");
        expect(output).toContain("libstudio-viewer.so.2");
        expect(["libgio-2.0", "libgtk-4"].filter((name) => output.includes(name))).toEqual([]);
    });

    it.each(["libgmodule-2.0.so.0,libgio-2.0.so.0", "libgio-2.0.so.0,libgmodule-2.0.so.0"])(
        "requires no shared library that another one of %s links",
        async (sharedLibrary) => {
            const { rpm } = await packageDepends({ Linked: sharedLibrary });
            expect(rpm).toContain("libgio-2.0.so.0()(64bit)");
            expect(rpm).not.toContain("libgmodule-2.0.so.0()(64bit)");
        },
    );

    it("requires the shared libraries that packaged binaries link, but none that the package contains", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-linked-"));
        const own = compileLinked(directory.path, "libstudio-own.so.0", ["libstudio-usb.so.1", "libresolv.so.2"]);

        const addon = compileLinked(directory.path, "addon.node", [
            "libstudio-own.so.0",
            "libstudio-hid.so.2",
            "libglib-2.0.so.0",
            "libX11.so.6",
        ]);

        const prebuilds = join(directory.path, "prebuilds");
        mkdirSync(prebuilds);
        compileLinked(prebuilds, "musl.node", ["libstudio-foreign.so.3", "libc.musl-x86_64.so.1"]);
        retarget(compileLinked(prebuilds, "foreign.node", ["libstudio-foreign.so.3"]));

        const { deb, rpm, output } = await packageDepends(
            { Own: "libstudio-own.so.0" },
            {
                addon,
                extraFiles: { "lib/cli-example/libstudio-own.so.0": own, "lib/cli-example/prebuilds": prebuilds },
            },
        );

        expect(rpm.filter((entry) => entry.includes("studio")).toSorted()).toEqual([
            "libstudio-hid.so.2()(64bit)",
            "libstudio-usb.so.1()(64bit)",
        ]);

        expect(rpm).toContain("libX11.so.6()(64bit)");
        expect(rpm.filter((entry) => /resolv|musl/.test(entry))).toEqual([]);
        expect(deb.filter((entry) => entry.includes(".so"))).toEqual([]);
        expect(output).toContain("lib/cli-example/libstudio-own.so.0 (libstudio-usb.so.1)");
        expect(output).toContain("(libstudio-hid.so.2)");

        expect(
            ["Own-1.0", "libglib-2.0", "libX11", "libresolv", "libstudio-foreign", "libc.musl"].filter((name) =>
                output.includes(name),
            ),
        ).toEqual([]);
    });

    it("requires no library that a packaged link names, and names the libraries of a linked binary once", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-linked-"));
        compileLinked(directory.path, "libstudio-own.so.0.1", ["libstudio-usb.so.1"]);
        symlinkSync("libstudio-own.so.0.1", join(directory.path, "libstudio-own.so.0"));
        compileLinked(directory.path, "libstudio-window.so.1", ["libstudio-own.so.0"]);

        const { rpm, output } = await packageDepends(
            { Own: "libstudio-own.so.0" },
            { extraFiles: { "lib/cli-example/vendor": directory.path } },
        );

        expect(rpm.filter((entry) => entry.includes("studio"))).toEqual(["libstudio-usb.so.1()(64bit)"]);
        expect(output).not.toContain("(libstudio-own.so.0)");
        expect(output.match(/\(libstudio-usb\.so\.1\)/g)).toHaveLength(1);
    });

    it("requires the glibc that its own architecture's binaries need, whatever other prebuilds need", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-deploy-glibc-"));
        const versions = join(directory.path, "versions.map");
        writeFileSync(versions, "GLIBC_99.0 { *; };");
        const foreign = compileLinked(directory.path, "foreign.node", [], [`-Wl,--version-script,${versions}`]);
        retarget(foreign);

        const { deb, rpm } = await packageDepends(
            { Studio: "libstudio.so.1" },
            {
                addon: compileLinked(directory.path, "addon.node", []),
                extraFiles: { "lib/cli-example/prebuilds/foreign.node": foreign },
            },
        );

        expect(deb).toContainEqual(expect.stringMatching(/^libc6 \(>= 2\.[\d.]+\)$/));
        expect(rpm).toContainEqual(expect.stringMatching(/^glibc >= 2\.[\d.]+$/));
    });

    it("translates the reason for a location request and gives a file type its icon", async () => {
        const reason = "Shows the weather at your location.";
        const translation = "Zeigt das Wetter an Ihrem Ort.";

        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                desktopEntry: { "X-Geoclue-Reason": reason },
                fileAssociations: [
                    {
                        extension: "forecast",
                        mimeType: "application/x-forecast",
                        description: "Forecast",
                        icon: "org.gtkx.example-forecast",
                    },
                ],
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        project.write("po/LINGUAS", "de\n");

        project.write(
            "po/de.po",
            String.raw`msgid ""
msgstr ""
"Language: de\n"
"Content-Type: text/plain; charset=UTF-8\n"
"Plural-Forms: nplurals=2; plural=(n != 1);\n"

msgid "${reason}"
msgstr "${translation}"
`,
        );

        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"]);
        const share = join(project.root, "build", process.arch, "stage/share");

        expect(readFileSync(join(share, "applications/org.gtkx.example.desktop"), "utf8").split("\n")).toContain(
            `X-Geoclue-Reason[de]=${translation}`,
        );

        expect(readFileSync(join(project.root, "po/de.po"), "utf8").split("\n")).toContain(`msgid "${reason}"`);
        await promisify(execFile)("update-mime-database", [join(share, "mime")]);

        expect(readFileSync(join(share, "mime/icons"), "utf8").split("\n")).toContain(
            "application/x-forecast:org.gtkx.example-forecast",
        );
    });

    it("gives the source line in a warning about a message that the metadata also uses", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "Card",
                summary: "Keeps cards",
                categories: ["Utility"],
                description: ["An application that keeps cards."],
                developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                homepage: "https://gtkx.dev",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" />');
        project.write("po/LINGUAS", "");

        project.write(
            "src/index.ts",
            `import { t } from "@gtkx/i18n";

export const cards = (count: number) =>
    t("{{count}} Cards", { count, defaultValue_one: "Card", defaultValue_other: "{{count}} Cards" });`,
        );

        const { stderr } = await promisify(execFile)(process.execPath, [
            fileURLToPath(new URL("../bin/gtkx.js", import.meta.url)),
            ...["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"],
        ]);

        expect(stderr).toContain("src/index.ts:4: ");
        expect(stderr).not.toContain(".pot:");
    });

    it("renders a source Flatpak that installs with pnpm 12's native binary and keeps workers and translations", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the source Flatpak manifest",
                categories: ["Utility"],
                keywords: ["example", "manifest"],
                description: ["An example application used to exercise a Flathub source manifest."],
                developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                releases: [{ version: "1.0.0", date: "2026-10-30" }],
                contentRating: {},
                flatpak: {
                    mode: "source",
                    source: { url: "https://example.org/cli-example.git", commit: "0".repeat(40) },
                },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n");
        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", readFileSync(new URL("../../i18n/tests/fixtures/fr.po", import.meta.url), "utf8"));

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
        );

        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak"]);

        expect(readdirSync(join(project.root, "po")).toSorted()).toEqual([
            "LINGUAS",
            "POTFILES.in",
            "fr.po",
            "org.gtkx.example.pot",
        ]);

        expect(readFileSync(join(project.root, "po/org.gtkx.example.pot"), "utf8")).toMatch(
            /^#\. Translators: .* Do NOT translate or localize the semicolons! .*\n#: .*\nmsgid "example;manifest;"$/m,
        );

        const manifest = parse(
            readFileSync(join(project.root, "build", process.arch, "targets/flatpak/org.gtkx.example.yml"), "utf8"),
        ) as { modules: { sources: Record<string, unknown>[]; "build-commands": string[] }[] };

        const module = manifest.modules.at(-1);

        const nativeBinaries = module?.sources
            .filter((source) => String(source.url).includes("/@pnpm/exe."))
            .map((source) => ({
                type: source.type,
                url: source.url,
                hasDigest: /^[\da-f]{128}$/.test(String(source.sha512)),
                onlyArches: source["only-arches"],
            }));

        expect(nativeBinaries).toEqual([
            {
                type: "archive",
                url: "https://registry.npmjs.org/@pnpm/exe.linux-arm64/-/exe.linux-arm64-12.23.0.tgz",
                hasDigest: true,
                onlyArches: ["aarch64"],
            },
            {
                type: "archive",
                url: "https://registry.npmjs.org/@pnpm/exe.linux-x64/-/exe.linux-x64-12.23.0.tgz",
                hasDigest: true,
                onlyArches: ["x86_64"],
            },
        ]);

        expect(module?.["build-commands"].some((command) => command.startsWith("test ! -d dist/workers ||"))).toBe(
            true,
        );

        expect(JSON.stringify(module)).not.toContain("pnpm.cjs");
        const metainfo = module?.sources.find((source) => source["dest-filename"] === "org.gtkx.example.metainfo.xml");
        expect(String(metainfo?.contents)).toContain('<translation type="gettext">org.gtkx.example</translation>');
        const localeConfig = module?.sources.find((source) => source["dest-filename"] === "gtkx-i18n.json");
        expect(JSON.parse(String(localeConfig?.contents))).toEqual({ localeDir: "../../share/locale" });

        expect(
            module?.["build-commands"].some((command) =>
                command.endsWith("gtkx-i18n.json ${FLATPAK_DEST}/lib/cli-example/gtkx-i18n.json"),
            ),
        ).toBe(true);
    });

    it("requires no GTK or libadwaita package for bindings the project does not generate under future.v3UseGlitter", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            future: { v3UseGlitter: true },
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb,rpm"]);

        for (const packager of ["deb", "rpm"]) {
            const path = join(project.root, "build", process.arch, "targets", packager, "nfpm.yaml");
            const { depends } = parse(readFileSync(path, "utf8")) as { depends: string[] };
            expect(depends.filter((entry) => /gtk-?4|adwaita-1|^libadwaita/.test(entry))).toEqual([]);
        }
    });

    it.each([
        ["the installed Glitter", { glitter: true }],
        ["the downloaded Glitter", { future: { v3UseGlitter: true } }],
    ])("renders a source Flatpak that builds %s from the patches beside it", async (_, options) => {
        using installation = createFlatpakInstallationInMemory();
        vi.stubEnv("FLATPAK_USER_DIR", join(installation.path, "user"));

        onTestFinished(() => {
            vi.unstubAllEnvs();
        });

        const configFor = (flatpak: Record<string, unknown>) => ({
            applicationId: "org.gtkx.example",
            codegen: false,
            applicationIcon: "icon.svg",
            libraries: ["Speller-1.0"],
            girPath: ["gir"],
            agents: { reference: false, rules: false },
            ...options,
            deploy: {
                name: "CLI Example",
                summary: "Exercises the source Flatpak manifest",
                categories: ["Utility"],
                description: ["An example application used to exercise a Flathub source manifest."],
                developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                releases: [{ version: "1.0.0", date: "2026-12-23" }],
                contentRating: {},
                extraFiles: { "lib/cli-example-report": "dist-report" },
                flatpak: {
                    mode: "source",
                    source: { url: "https://example.org/cli-example.git", commit: "0".repeat(40) },
                    ...flatpak,
                },
            },
        });

        using project = createProject(configFor({ runtime: "org.gtkx.Platform", runtimeVersion: "1" }));
        linkWorkspaceBindings(project.root);
        writeGir(project, "Speller", "libglib-2.0.so.0", { name: "GtkSource", version: "5" });
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

        const deploy = (...args: string[]) =>
            invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak", ...args]);

        for (const file of ["glitter.node", "lib/libgtk-4.so.1", "share/gir-1.0/GtkSource-5.gir"]) {
            project.write(`dist-report/glitter/${file}`, "");
        }

        await installRuntime(installation.path, "org.gtkx.Platform", []);
        expect(await deploy()).not.toContain("GtkSource-5");
        const config = configFor({ modules: [{ name: "libspelling" }] });
        project.write("gtkx.config.ts", `export default ${JSON.stringify(config)};`);
        await deploy("--skip-build");
        const output = join(project.root, "build", process.arch, "targets/flatpak");

        const manifest = parse(readFileSync(join(output, "org.gtkx.example.yml"), "utf8")) as {
            "runtime-version": string;
            cleanup: string[];
            modules: unknown[];
        };

        const env: unknown = expect.objectContaining({ GTKX_GLITTER_PREFIX: "/app" });
        const buildOptions: unknown = expect.objectContaining({ env });
        expect(manifest["runtime-version"]).toBe(String(Number.parseInt(GLITTER_VERSION, 10)));

        expect(manifest.modules).toEqual([
            "glitter/glitter.json",
            "glitter/gtksourceview.json",
            "glitter/gir.json",
            { name: "libspelling" },
            expect.objectContaining({ name: "cli-example", "build-options": buildOptions }),
        ]);

        expect(JSON.stringify(manifest.modules)).toContain("lib/libcairo*.so*");
        expect(JSON.stringify(manifest.modules)).toContain("lib/libgtksourceview-5.so.0*");
        expect(JSON.stringify(manifest.modules)).toContain("Files: lib/cli-example-report/glitter/*");
        expect(JSON.stringify(manifest.modules)).toContain("dist-report/glitter/lib/libgtk-4.so.1");
        expect(JSON.stringify(manifest.modules)).not.toContain("dist-report/glitter/share/gir-1.0");

        expect(manifest.cleanup).toEqual(
            expect.arrayContaining(["Gtk-4.0", "GtkSource-5"].map((name) => `/lib/girepository-1.0/${name}.typelib`)),
        );

        const patches = manifest.modules
            .filter((module) => typeof module === "string")
            .flatMap((module) => readFileSync(join(output, module), "utf8").match(/[^"]+\.patch/g) ?? []);

        expect(patches).not.toEqual([]);
        expect(patches.filter((patch) => !existsSync(join(output, "glitter", patch)))).toEqual([]);
    });

    it("refuses a source Flatpak that builds Glitter on the GNOME runtime of another version", async () => {
        const source = { url: "https://example.org/cli-example.git", commit: "0".repeat(40) };

        const project = createHelperProject(
            { glitter: true },
            { homepage: "https://gtkx.dev", flatpak: { mode: "source", runtimeVersion: "51", source } },
        );

        linkWorkspaceBindings(project.root);
        project.write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n");
        const deploy = () => invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak"]);
        await expect(deploy()).rejects.toThrow();
        expect(existsSync(join(project.root, "dist"))).toBe(false);
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");
        const version = String(Number.parseInt(GLITTER_VERSION, 10));
        project.write("gtkx.config.ts", config.replace('"runtimeVersion":"51"', `"runtimeVersion":"${version}"`));
        await deploy();
    });

    it.each(["prebuilt", "source"])(
        "takes the paths of the modules of a %s Flatpak from the project root under future.v3ProjectModulePaths",
        async (mode) => {
            const project = createModulesProject(
                mode,
                [
                    {
                        name: "hello",
                        sources: [
                            { type: "file", path: "vendor/hello.txt" },
                            { type: "patch", paths: ["vendor/hello.patch"] },
                            "vendor/hello-sources.json",
                        ],
                        modules: [{ name: "words", sources: [{ type: "dir", path: "vendor/speller" }] }],
                    },
                    "vendor/speller/speller.yml",
                ],
                { v3ProjectModulePaths: true },
            );

            project.write("vendor/hello.txt", "hello");
            project.write("vendor/hello.patch", "patch");
            project.write("vendor/hello-sources.json", '[{ "type": "file", "path": "vendor/listed.txt" }]');
            project.write("vendor/listed.txt", "listed");
            project.write("vendor/speller/words.txt", "words");

            project.write(
                "vendor/speller/speller.yml",
                "name: speller\nsources:\n  - type: file\n    path: words.txt\n  - type: git\n    tag: 1.10\n",
            );

            expect(await project.deploy()).not.toContain("v3ProjectModulePaths");
            const modules = project.manifestModules();

            expect(modules.flatMap((module) => packagedContents(project.directory, module))).toEqual([
                "hello",
                "patch",
                "listed",
                "speller.yml,words.txt",
                "words",
            ]);

            expect(modules[1]?.sources).toContainEqual({ type: "git", tag: "1.10" });
            expect(JSON.stringify(modules)).not.toContain(project.root);
            expect(JSON.stringify(modules).includes('"../')).toBe(mode === "prebuilt");
        },
    );

    it("refuses a module's file outside the project only in a source Flatpak, whose manifest is published", async () => {
        using shared = mkdtempDisposableSync(join(tmpdir(), "gtkx-shared-"));
        writeFileSync(join(shared.path, "shared.txt"), "shared");
        const modules = [{ name: "shared", sources: [{ type: "file", path: join(shared.path, "shared.txt") }] }];
        const project = createModulesProject("source", modules, { v3ProjectModulePaths: true });
        await expect(project.deploy()).rejects.toThrow();
        const config = readFileSync(join(project.root, "gtkx.config.ts"), "utf8");
        project.write("gtkx.config.ts", config.replace('"mode":"source"', '"mode":"prebuilt"'));
        await project.deploy();
        const [module] = project.manifestModules();
        expect(packagedContents(project.directory, module)).toEqual(["shared"]);
    });

    it("keeps the paths of a Flatpak's modules as written without the flag, and warns about relative ones", async () => {
        const module = (path: string) => ({ name: "hello", sources: [{ type: "file", path }] });
        const relativeModules = [module("../../../../vendor/hello.txt"), "../../../../vendor/speller.yml"];
        const project = createModulesProject("prebuilt", relativeModules, {});
        expect(await project.deploy()).toContain("v3ProjectModulePaths");
        expect(project.manifestModules()).toEqual(relativeModules);
        const absolute = createModulesProject("prebuilt", [module("/opt/vendor/hello.txt")], {});
        expect(await absolute.deploy()).not.toContain("v3ProjectModulePaths");
    });

    it("warns about the shared libraries that the Flatpak's runtime lacks until modules are configured", async () => {
        using installation = createFlatpakInstallationInMemory();
        vi.stubEnv("FLATPAK_USER_DIR", join(installation.path, "user"));

        onTestFinished(() => {
            vi.unstubAllEnvs();
        });

        const configFor = (modules: unknown[]) => ({
            applicationId: "org.gtkx.example",
            codegen: true,
            applicationIcon: "icon.svg",
            agents: { reference: false, rules: false },
            libraries: ["Shipped-1.0", "Missing-1.0"],
            girPath: ["gir"],
            deploy: {
                name: "CLI Example",
                summary: "Exercises the deployment command",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                flatpak: { runtime: "org.gtkx.Platform", runtimeVersion: "1", modules },
            },
        });

        using project = createProject(configFor([]));
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        writeGir(project, "Shipped", "libshipped-1.so.0,libstudio-internal.so.156");
        writeGir(project, "Missing", "libmissing-1.so.0");
        const addon = installedLibrary("libgtksourceview-5.so.0");
        const addonLibraries = readElfInfo(addon).needed;
        const missingFromAddon = addonLibraries.filter((name) => name.startsWith("libxml2.so"));
        expect(missingFromAddon).toHaveLength(1);
        project.write("src/addon.node", readFileSync(addon));
        project.write("src/index.ts", 'import addon from "./addon.node?url"; process.stdout.write(addon);');

        const deploy = (...args: string[]) =>
            invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak", ...args]);

        const lacking = ["libmissing-1.so.0", "libstudio-internal.so.156", ...missingFromAddon];
        const lackingIn = (output: string) => lacking.filter((name) => output.includes(name));
        expect(lackingIn(await deploy())).toEqual([]);

        await installRuntime(installation.path, "org.gtkx.Platform", [
            "libshipped-1.so.0",
            ...addonLibraries.filter((name) => !missingFromAddon.includes(name)),
        ]);

        const output = await deploy("--skip-build");
        expect(lackingIn(output)).toEqual(lacking);
        expect(output).not.toContain("libshipped-1.so.0");
        project.write("gtkx.config.ts", `export default ${JSON.stringify(configFor([{ name: "missing" }]))};`);
        expect(lackingIn(await deploy("--skip-build"))).toEqual([]);
    });

    it("replaces a Flatpak installed from elsewhere, and later updates it without removing it first", async () => {
        using installation = createFlatpakInstallationInMemory();
        const user = join(installation.path, "user");
        const application = join(installation.path, "application");
        const elsewhere = join(installation.path, "elsewhere");
        const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
        const deployed = join(user, "app/org.gtkx.example", arch, "stable");
        const active = join(deployed, "active");
        vi.stubEnv("FLATPAK_USER_DIR", user);

        onTestFinished(() => {
            vi.unstubAllEnvs();
        });

        await startSystemBus();
        await installRuntime(installation.path, "org.gtkx.Platform", []);
        mkdirSync(join(application, "files"), { recursive: true });
        mkdirSync(join(application, "export"));
        const runtime = `org.gtkx.Platform/${arch}/1`;

        writeFileSync(
            join(application, "metadata"),
            `[Application]\nname=org.gtkx.example\nruntime=${runtime}\nsdk=${runtime}\n`,
        );

        await flatpak("build-export", "--disable-sandbox", elsewhere, application, "stable");
        await flatpak("install", "--user", "--noninteractive", elsewhere, "org.gtkx.example");

        using project = createProject({
            applicationId: "org.gtkx.example",
            codegen: false,
            applicationIcon: "icon.svg",
            agents: { reference: false, rules: false },
            deploy: {
                name: "CLI Example",
                summary: "Exercises the installation of a Flatpak",
                categories: ["Utility"],
                description: ["An example application used to exercise real deployment output."],
                developer: { name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
                flatpak: {
                    runtime: "org.gtkx.Platform",
                    runtimeVersion: "1",
                    shouldInstall: true,
                    shouldEmitBundle: false,
                },
            },
        });

        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

        project.write(
            "tools/flatpak-builder",
            `#!/bin/sh
            for argument; do case $argument in --repo=*) repository=\${argument#--repo=} ;; esac; done
            echo built >> ${application}/files/builds
            exec flatpak build-export --disable-fsync --disable-sandbox "$repository" ${application} stable`,
        );

        chmodSync(join(project.root, "tools/flatpak-builder"), 0o755);
        vi.stubEnv("PATH", `${join(project.root, "tools")}:${process.env.PATH ?? ""}`);
        linkWorkspaceBindings(project.root);
        const installed = [readlinkSync(active)];
        const deploy = (...args: string[]) => invoke(["deploy", "--cwd", project.root, "--target", "flatpak", ...args]);
        await deploy();
        installed.push(readlinkSync(active));
        const presence: boolean[] = [];

        const watcher = watch(deployed, () => {
            presence.push(existsSync(active));
        });

        await deploy("--skip-build");
        watcher.close();
        installed.push(readlinkSync(active));
        expect(new Set(installed).size).toBe(3);
        expect(presence).toContain(true);
        expect(presence).not.toContain(false);
    });

    it("stops a source Flatpak whose pinned commit lacks the lockfile it installs from", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the source Flatpak manifest",
                categories: ["Utility"],
                description: ["An example application used to exercise a Flathub source manifest."],
                developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                releases: [{ version: "1.0.0", date: "2026-11-05" }],
                contentRating: {},
                flatpak: { mode: "source", source: { url: "https://example.org/cli-example.git" } },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n");
        project.write(".gitignore", "node_modules/\nbuild/\ndist/\npnpm-lock.yaml\n");

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
        );

        const git = (...args: string[]) =>
            promisify(execFile)(
                "git",
                ["-c", "user.name=GTKX", "-c", "user.email=hello@gtkx.dev", "-c", "commit.gpgSign=false", ...args],
                { cwd: project.root },
            );

        await git("init", "--quiet");
        await git("add", "--all");
        await git("commit", "--quiet", "--message", "Release without the lockfile");
        const preview = () => invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak"]);
        await expect(preview()).rejects.toThrow();
        await git("add", "--force", "pnpm-lock.yaml");
        await git("commit", "--quiet", "--message", "Commit the lockfile");
        await preview();

        expect(existsSync(join(project.root, "build", process.arch, "targets/flatpak/generated-sources.json"))).toBe(
            true,
        );
    });

    it("renders a source Flatpak that installs a Yarn 4 project with its pinned Yarn release", async () => {
        const digest =
            "b2e1e7524f654f2749d32b4ebcb4622473cb5bcbc485df2007e12a154e50162a4d795526768bc5f5b8f81717bfd79deb" +
            "2472813d86fb5ae2eb551fa9c872b08f";

        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the source Flatpak manifest",
                categories: ["Utility"],
                description: ["An example application used to exercise a Flathub source manifest."],
                developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                releases: [{ version: "1.0.0", date: "2026-11-04" }],
                contentRating: {},
                flatpak: {
                    mode: "source",
                    source: { url: "https://example.org/cli-example.git", commit: "0".repeat(40) },
                },
            },
        });

        linkWorkspaceBindings(project.root);

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                license: "MIT",
                packageManager: `yarn@4.18.1+sha512.${digest}`,
                dependencies: {},
            }),
        );

        project.write(
            "yarn.lock",
            '__metadata:\n  version: 10\n  cacheKey: 10c0\n\n"cli-example@workspace:.":\n  version: 0.0.0-use.local\n' +
                '  resolution: "cli-example@workspace:."\n  languageName: unknown\n  linkType: soft\n',
        );

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
        );

        await invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak"]);

        const manifest = parse(
            readFileSync(join(project.root, "build", process.arch, "targets/flatpak/org.gtkx.example.yml"), "utf8"),
        ) as {
            modules: {
                "build-options": { "append-path": string; env: Record<string, string> };
                sources: Record<string, unknown>[];
                "build-commands": string[];
            }[];
        };

        const module = manifest.modules.at(-1);

        expect(module?.sources).toContainEqual({
            type: "file",
            url: "https://repo.yarnpkg.com/4.18.1/packages/yarnpkg-cli/bin/yarn.js",
            sha512: digest,
            dest: "flatpak-yarn",
            "dest-filename": "yarn.cjs",
        });

        expect(module?.sources).toContainEqual({
            type: "script",
            dest: "flatpak-yarn",
            "dest-filename": "yarn",
            commands: ['exec node /run/build/cli-example/flatpak-yarn/yarn.cjs "$@"'],
        });

        expect(module?.["build-options"]["append-path"]).toBe(
            "/run/build/cli-example/flatpak-yarn:/usr/lib/sdk/node26/bin",
        );

        expect(module?.["build-options"].env).toEqual({
            npm_config_nodedir: "/usr/lib/sdk/node26",
            YARN_ENABLE_NETWORK: "0",
            YARN_ENABLE_GLOBAL_CACHE: "0",
            YARN_GLOBAL_FOLDER: "/run/build/cli-example/flatpak-node/yarn-berry",
        });

        expect(module?.["build-commands"].slice(0, 3)).toEqual([
            "yarn plugin import /run/build/cli-example/flatpak-node/flatpak-yarn.js",
            "yarn convertToZip /usr/lib/sdk/node26/bin/yarn",
            "yarn install --immutable",
        ]);
    });

    it("refuses to vendor a Yarn 4 project that does not pin Yarn", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "CLI Example",
                summary: "Exercises the source Flatpak manifest",
                categories: ["Utility"],
                description: ["An example application used to exercise a Flathub source manifest."],
                developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                license: "MIT",
                homepage: "https://gtkx.dev",
                releases: [{ version: "1.0.0", date: "2026-11-06" }],
                contentRating: {},
                flatpak: {
                    mode: "source",
                    source: { url: "https://example.org/cli-example.git", commit: "0".repeat(40) },
                },
            },
        });

        linkWorkspaceBindings(project.root);

        project.write(
            "yarn.lock",
            '__metadata:\n  version: 10\n  cacheKey: 10c0\n\n"cli-example@workspace:.":\n  version: 0.0.0-use.local\n' +
                '  resolution: "cli-example@workspace:."\n  dependencies:\n    gtkx-unpublished-package: "npm:^1.0.0"\n' +
                '  languageName: unknown\n  linkType: soft\n\n"gtkx-unpublished-package@npm:^1.0.0":\n' +
                '  version: 1.0.0\n  resolution: "gtkx-unpublished-package@npm:1.0.0"\n' +
                `  checksum: 10c0/${"0".repeat(128)}\n  languageName: node\n  linkType: hard\n`,
        );

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="blue"/></svg>',
        );

        const deploy = invoke(["deploy", "--cwd", project.root, "--print-manifests", "--target", "flatpak"]);
        await expect(deploy).rejects.toThrow();
    });

    it("stops a source Flatpak of a workspace member", async () => {
        using project = createProject();

        project.write(
            "package.json",
            JSON.stringify({ name: "studio", private: true, type: "module", workspaces: ["apps/*"] }),
        );

        project.write("yarn.lock", "__metadata:\n  version: 10\n  cacheKey: 10c0\n");

        project.write(
            "apps/swatches/package.json",
            JSON.stringify({ name: "swatches", version: "1.0.0", type: "module", license: "MIT", dependencies: {} }),
        );

        project.write(
            "apps/swatches/gtkx.config.ts",
            `export default ${JSON.stringify({
                applicationId: "org.gtkx.swatches",
                codegen: false,
                agents: { reference: false, rules: false },
                deploy: {
                    name: "Swatches",
                    summary: "Exercises a workspace member's source Flatpak",
                    categories: ["Utility"],
                    description: ["An example application inside a workspace."],
                    developer: { id: "dev.gtkx", name: "GTKX", email: "hello@gtkx.dev" },
                    license: "MIT",
                    homepage: "https://gtkx.dev",
                    flatpak: {
                        mode: "source",
                        source: { url: "https://example.org/studio.git", commit: "0".repeat(40) },
                    },
                },
            })};`,
        );

        project.write("apps/swatches/src/index.ts", 'export const greeting = "hello from a member";');
        const app = join(project.root, "apps/swatches");
        const deploy = invoke(["deploy", "--cwd", app, "--print-manifests", "--target", "flatpak"]);
        await expect(deploy).rejects.toThrow();
        expect(existsSync(join(app, "build"))).toBe(false);
    });

    it("encodes the path of a screenshot file in its URL", async () => {
        const app = "apps/notes & tasks";

        const configFor = (deploy: Record<string, unknown>) =>
            `export default ${JSON.stringify({
                applicationId: "org.gtkx.example",
                codegen: false,
                agents: { reference: false, rules: false },
                applicationIcon: "icon.svg",
                deploy: {
                    name: "CLI Example",
                    summary: "Exercises the deployment command",
                    categories: ["Utility"],
                    description: ["An example application used to exercise real deployment output."],
                    developer: { name: "GTKX", email: "hello@gtkx.dev" },
                    license: "MIT",
                    node: { source: "host", shouldStrip: false },
                    screenshots: [{ file: "shots/main window.png" }, { file: "./shots/50% #1?.png" }],
                    ...deploy,
                },
            })};`;

        using project = createProject();
        linkWorkspaceBindings(project.root);
        const root = join(project.root, app);
        project.write(`${app}/package.json`, readFileSync(join(project.root, "package.json")));
        project.write(`${app}/src/index.ts`, readFileSync(join(project.root, "src/index.ts")));
        project.write(`${app}/LICENSE`, "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
        project.write(`${app}/icon.svg`, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');
        const git = (...args: string[]) => promisify(execFile)("git", args, { cwd: project.root });
        await git("init", "--quiet");
        await git("remote", "add", "origin", "https://github.com/gtkx-org/studio.git");

        const deployedUrls = async (deploy: Record<string, unknown>, ...args: string[]) => {
            project.write(`${app}/gtkx.config.ts`, configFor(deploy));
            await invoke(["deploy", "--cwd", root, "--print-manifests", "--target", "deb", ...args]);
            const metainfo = join(root, "build", process.arch, "stage/share/metainfo/org.gtkx.example.metainfo.xml");

            return [...readFileSync(metainfo, "utf8").matchAll(/<image>(.*)<\/image>/g)].map(([, url]) => url);
        };

        const repository = "https://raw.githubusercontent.com/gtkx-org/studio/main/apps/notes%20%26%20tasks";

        expect(await deployedUrls({})).toEqual([
            `${repository}/shots/main%20window.png`,
            `${repository}/shots/50%25%20%231%3F.png`,
        ]);

        const screenshotBaseUrl = "https://example.com/raw%20files/";

        expect(await deployedUrls({ screenshotBaseUrl }, "--skip-build")).toEqual([
            "https://example.com/raw%20files/shots/main%20window.png",
            "https://example.com/raw%20files/shots/50%25%20%231%3F.png",
        ]);
    });

    it("rejects a project without a deploy section", async () => {
        using project = createProject();
        await expect(invoke(["deploy", "--cwd", project.root, "--print-manifests"])).rejects.toThrow();
    });
});
