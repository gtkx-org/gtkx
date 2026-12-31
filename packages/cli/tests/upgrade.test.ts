import { GLITTER_RANGE } from "@gtkx/utils";
import { runCommand } from "citty";
import {
    existsSync,
    mkdirSync,
    mkdtempDisposableSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { inc, prerelease } from "semver";
import { stdout, stderr } from "test-console";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { createCommand } from "../dist/command.js";
import { startDevSession, writeWidgetApp } from "./invoke.js";
import { createProject } from "./project.js";

type LoggedCommand = { name: string; cwd: string; args: string[]; settings: Record<string, string> };

type RegistryOptions = {
    yarnVersion?: string;
    versions?: [string, ...string[]];
    unpublished?: string[];
    peers?: Record<string, Record<string, string>>;
    optionalPeers?: string[];
    libraries?: Record<string, Record<string, string>>;
    isInstallFailing?: boolean;
    latest?: string;
    isReachable?: boolean;
    isAnswerHeld?: boolean;
};

const SETTINGS_FILES = [".npmrc", ".yarnrc.yml", "pnpm-workspace.yaml"];
const LOCKFILES: Record<string, string> = { npm: "package-lock.json", pnpm: "pnpm-lock.yaml", yarn: "yarn.lock" };
const UNFROZEN_INSTALL_FLAGS: Record<string, string> = { pnpm: "--no-frozen-lockfile", yarn: "--no-immutable" };

const { version: CLI_VERSION } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
};

const CLI_DIST_TAG = prerelease(CLI_VERSION)?.[0] ?? "latest";
const STABLE_VERSION = CLI_DIST_TAG === "latest" ? CLI_VERSION : "1.6.0";
const NEWER_VERSION = inc(CLI_VERSION, "minor") ?? CLI_VERSION;
const PRERELEASES: [string, ...string[]] = ["2.0.0-beta.11", "2.0.0-beta.12", "2.0.0-beta.13"];
const SEMVER = createRequire(import.meta.url).resolve("semver");

const publishedReleases = (latest: string, versions?: string[]) =>
    versions === undefined
        ? {
              "dist-tags": { [CLI_DIST_TAG]: CLI_VERSION, latest },
              versions: [...new Set(["1.6.0", ...PRERELEASES, CLI_VERSION, latest])],
          }
        : { "dist-tags": { latest: versions.at(-1) }, versions };

const invoke = async (args: string[]) => {
    let output = "";
    let errors = "";

    await stderr.inspectAsync(async (chunks) => {
        await stdout.inspectAsync(async (messages) => {
            await runCommand(createCommand(), { rawArgs: args });
            output = messages.join("");
        });

        errors = chunks.join("");
    });

    return output + errors;
};

const createPackageManagers = (
    directory: string,
    {
        yarnVersion = "4.18.1",
        versions,
        unpublished = [],
        peers = {},
        optionalPeers = [],
        libraries = {},
        isInstallFailing = false,
        latest = STABLE_VERSION,
        isReachable = true,
        isAnswerHeld = false,
    }: RegistryOptions,
) => {
    const bin = join(directory, "node_modules/.bin");
    const log = join(directory, "commands.log");
    const answer = join(directory, "registry-answer");
    mkdirSync(bin, { recursive: true });

    for (const name of ["npm", "pnpm", "yarn"]) {
        const isYarnClassic = name === "yarn" && yarnVersion.startsWith("1.");
        const unfrozenInstallFlag = isYarnClassic ? undefined : UNFROZEN_INSTALL_FLAGS[name];

        writeFileSync(
            join(bin, name),
            `#!${process.execPath}
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import semver from ${JSON.stringify(SEMVER)};
const args = process.argv.slice(2);
const isYarnClassic = ${JSON.stringify(isYarnClassic)};
const isYarnBerry = ${JSON.stringify(name === "yarn" && !isYarnClassic)};
const lockfile = ${JSON.stringify(LOCKFILES[name])};
const libraries = ${JSON.stringify(libraries)};
const releasesFor = (name) =>
    ${JSON.stringify(unpublished)}.includes(name)
        ? ${JSON.stringify(publishedReleases(latest, versions?.slice(0, -1)))}
        : ${JSON.stringify(publishedReleases(latest, versions))};
if (args[0] === "--version") {
    console.log(${JSON.stringify(name === "yarn" ? yarnVersion : "11.0.0")});
    process.exit(0);
}
const settings = Object.fromEntries(
    ${JSON.stringify(SETTINGS_FILES)}.filter((file) => existsSync(file)).map((file) => [file, readFileSync(file, "utf8")]),
);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ name: ${JSON.stringify(name)}, cwd: process.cwd(), args, settings }) + "\\n");
if (args.includes("view") || args.includes("info")) {
    while (${JSON.stringify(isAnswerHeld)} && !existsSync(${JSON.stringify(answer)})) await setTimeout(50);
    if (!${JSON.stringify(isReachable)}) {
        console.error("npm error code ENOTFOUND");
        process.exit(1);
    }
    const [, packageName] = /^(@?[^@]+)/.exec(args.find((arg) => arg.includes("gtkx")));
    const document = {
        name: packageName,
        ...releasesFor(packageName),
        peerDependencies: ${JSON.stringify(peers)}[packageName],
        peerDependenciesMeta: Object.fromEntries(${JSON.stringify(optionalPeers)}.map((peer) => [peer, { optional: true }])),
    };
    if (isYarnClassic) {
        console.log(JSON.stringify({ type: "warning", data: "package.json: No license field" }));
        console.log(JSON.stringify({ type: "inspect", data: document }));
    } else {
        console.log(JSON.stringify(${JSON.stringify(name)} === "npm" ? [document] : document));
    }
}
if (${JSON.stringify(isInstallFailing)} && args[0] === "install") {
    writeFileSync(lockfile, "partial");
    process.exit(1);
}
if (args[0] === "install" && process.env.CI && ${JSON.stringify(unfrozenInstallFlag)} !== undefined && !args.includes(${JSON.stringify(unfrozenInstallFlag)})) {
    console.error("The lockfile is frozen");
    process.exit(1);
}
const write = (name, manifest) => {
    mkdirSync("node_modules/" + name, { recursive: true });
    writeFileSync("node_modules/" + name + "/package.json", JSON.stringify({ name, ...manifest }));
};
const lockKey = (name, range) => ${JSON.stringify(name === "npm")} ? "node_modules/" + name : name + "@npm:" + range;
if ((args[0] === "install" || args[0] === "set") && existsSync("package.json")) {
    const { dependencies, devDependencies, resolutions } = JSON.parse(readFileSync("package.json", "utf8"));
    const listed = { ...dependencies, ...devDependencies, ...resolutions };
    const resolve = (name, spec) => name.includes("gtkx") ? semver.maxSatisfying(releasesFor(name).versions, spec) : null;
    for (const [name, spec] of Object.entries(listed)) {
        const version = resolve(name, spec);
        if (version !== null) write(name, { version });
    }
    const text = existsSync(lockfile) ? readFileSync(lockfile, "utf8") : "";
    const document = text.startsWith("{") ? JSON.parse(text) : {};
    const locks = ${JSON.stringify(name)} === "npm" ? (document.packages ??= {}) : document;
    if (args[0] === "set") locks[args[2]] = { version: args[3].replace("npm:", "") };
    for (const [library, required] of Object.entries(libraries)) {
        write(library, { version: "1.0.0", dependencies: required });
        for (const [name, range] of Object.entries(required)) {
            const pinned = (${JSON.stringify(name)} === "yarn" ? resolutions : listed)?.[name];
            const key = lockKey(name, range);
            const version = pinned === undefined ? locks[key]?.version ?? resolve(name, range) : resolve(name, pinned);
            locks[key] = { version };
            write(name, { version });
        }
    }
    if (isYarnBerry || Object.keys(libraries).length > 0) writeFileSync(lockfile, JSON.stringify(document));
}
`,
            { mode: 0o755 },
        );
    }

    vi.stubEnv("PATH", `${bin}:${process.env.PATH ?? ""}`);

    return {
        commands: (): LoggedCommand[] =>
            existsSync(log)
                ? readFileSync(log, "utf8")
                      .trim()
                      .split("\n")
                      .map((line) => JSON.parse(line) as LoggedCommand)
                : [],
        answer: () => writeFileSync(answer, ""),
    };
};

const createTemporaryProject = (files: Record<string, string>, options: RegistryOptions = {}) => {
    const directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-upgrade-"));
    const root = join(directory.path, "project");

    const write = (path: string, content: string) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
    };

    for (const [path, content] of Object.entries(files)) {
        write(path, content);
    }

    const { commands } = createPackageManagers(directory.path, options);

    return {
        root,
        write,
        read: (path: string) => readFileSync(join(root, path), "utf8"),
        files: () =>
            Object.fromEntries(
                readdirSync(root, { recursive: true, withFileTypes: true })
                    .filter((entry) => entry.isFile())
                    .map((entry) => [
                        join(entry.parentPath, entry.name),
                        readFileSync(join(entry.parentPath, entry.name), "utf8"),
                    ]),
            ),
        commands,
        [Symbol.dispose]: () => directory[Symbol.dispose](),
    };
};

const installs = (commands: LoggedCommand[]) =>
    commands
        .filter(({ args }) => !args.includes("view") && !args.includes("info"))
        .map(({ name, cwd, args }) => ({ name, cwd, args }));

const manifest = (dependencies: Record<string, string>, devDependencies: Record<string, string> = {}) =>
    `${JSON.stringify({ name: "app", version: "1.0.0", dependencies, devDependencies }, null, 2)}\n`;

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("gtkx upgrade", () => {
    it("moves every GTKX spec of an npm project to the requested version, keeping range styles and other locks", async () => {
        using project = createTemporaryProject(
            {
                "package.json": manifest(
                    { "@gtkx/react": "^2.0.0-beta.11", react: "^19.3.0" },
                    { "@gtkx/cli": "~2.0.0-beta.11", "create-gtkx": "2.0.0-beta.11" },
                ),
                "package-lock.json": JSON.stringify({
                    lockfileVersion: 3,
                    packages: {
                        "": { name: "app" },
                        "node_modules/@gtkx/react": { version: "2.0.0-beta.11" },
                        "node_modules/@gtkx/cli/node_modules/@gtkx/codegen": { version: "2.0.0-beta.11" },
                        "node_modules/create-gtkx": { version: "2.0.0-beta.11" },
                        "node_modules/react": { version: "19.3.0" },
                    },
                }),
            },
            { versions: PRERELEASES },
        );

        await invoke(["upgrade", "2.0.0-beta.13", "--cwd", project.root]);

        expect(project.read("package.json")).toBe(
            manifest(
                { "@gtkx/react": "^2.0.0-beta.13", react: "^19.3.0" },
                { "@gtkx/cli": "~2.0.0-beta.13", "create-gtkx": "2.0.0-beta.13" },
            ),
        );

        const lockfile = JSON.parse(project.read("package-lock.json")) as { packages: Record<string, unknown> };
        expect(Object.keys(lockfile.packages)).toEqual(["", "node_modules/react"]);

        expect(installs(project.commands())).toEqual([
            { name: "npm", cwd: project.root, args: ["install"] },
            { name: "npm", cwd: project.root, args: ["dedupe"] },
        ]);
    });

    it("upgrades pnpm catalogs and workspace members to the newest release on the project's dist-tag", async () => {
        using project = createTemporaryProject({
            "pnpm-workspace.yaml": [
                "packages:",
                "  - apps/*",
                "# GTKX packages move together",
                "catalog:",
                '  "@gtkx/react": ^2.0.0-beta.11',
                "  react: ^19.3.0",
                "catalogs:",
                "  gtkx:",
                '    "@gtkx/cli": ~2.0.0-beta.11',
                "",
            ].join("\n"),
            "apps/one/package.json": manifest({ "@gtkx/react": "catalog:" }, { "@gtkx/cli": "catalog:gtkx" }),
            "apps/two/package.json": manifest({ "@gtkx/css": "^2.0.0-beta.11" }),
        });

        await invoke(["upgrade", "--cwd", join(project.root, "apps/two")]);
        const workspace = project.read("pnpm-workspace.yaml");

        expect(parse(workspace)).toEqual({
            packages: ["apps/*"],
            catalog: { "@gtkx/react": `^${CLI_VERSION}`, react: "^19.3.0" },
            catalogs: { gtkx: { "@gtkx/cli": `~${CLI_VERSION}` } },
            minimumReleaseAgeExclude: ["@gtkx/*", "create-gtkx"],
        });

        expect(workspace).toContain("# GTKX packages move together");

        expect(project.read("apps/one/package.json")).toBe(
            manifest({ "@gtkx/react": "catalog:" }, { "@gtkx/cli": "catalog:gtkx" }),
        );

        expect(project.read("apps/two/package.json")).toBe(manifest({ "@gtkx/css": `^${CLI_VERSION}` }));

        expect(installs(project.commands())).toEqual([
            { name: "pnpm", cwd: project.root, args: ["install", "--no-frozen-lockfile"] },
            { name: "pnpm", cwd: project.root, args: ["dedupe"] },
        ]);
    });

    it.each([
        { yarnVersion: "1.22.22", packageManager: undefined, commands: [["install"]] },
        { yarnVersion: "4.18.1", packageManager: "yarn@4.18.1", commands: [["install", "--no-immutable"], ["dedupe"]] },
    ])(
        "upgrades a Yarn $yarnVersion workspace from one of its members",
        async ({ yarnVersion, packageManager, commands }) => {
            using project = createTemporaryProject(
                {
                    "package.json": JSON.stringify({
                        name: "studio",
                        private: true,
                        workspaces: ["packages/*"],
                        packageManager,
                    }),
                    "yarn.lock": "",
                    "packages/app/package.json": manifest({ "@gtkx/react": "^2.0.0-beta.11" }),
                },
                { yarnVersion, versions: PRERELEASES },
            );

            await invoke(["upgrade", "2.0.0-beta.13", "--cwd", join(project.root, "packages/app")]);
            expect(project.read("packages/app/package.json")).toBe(manifest({ "@gtkx/react": "^2.0.0-beta.13" }));

            expect(installs(project.commands())).toEqual(
                commands.map((args) => ({ name: "yarn", cwd: project.root, args })),
            );
        },
    );

    it("moves a shared package's GTKX peer ranges only when they exclude the new version", async () => {
        using project = createTemporaryProject({
            "package.json": JSON.stringify({ name: "studio", private: true }),
            "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
            "packages/ui/package.json": JSON.stringify({
                name: "ui",
                peerDependencies: {
                    "@gtkx/react": "^1.6.0",
                    "@gtkx/css": "^1.6.0 || ^2.0.0-beta.11",
                    "@gtkx/runtime": ">=1.6.0",
                },
            }),
        });

        const output = await invoke(["upgrade", "2.0.0-beta.13", "--cwd", project.root]);

        expect(JSON.parse(project.read("packages/ui/package.json"))).toHaveProperty("peerDependencies", {
            "@gtkx/react": "^2.0.0-beta.13",
            "@gtkx/css": "^1.6.0 || ^2.0.0-beta.11",
            "@gtkx/runtime": ">=1.6.0",
        });

        expect(output).toContain("GTKX packages are on 2.0.0-beta.13");
    });

    it("refuses a GTKX peer range it cannot move that excludes the new version before changing any file", async () => {
        using project = createTemporaryProject({
            "package.json": JSON.stringify({ name: "ui", peerDependencies: { "@gtkx/react": "1.5.x || 1.6.x" } }),
            "pnpm-lock.yaml": "",
        });

        const files = project.files();
        await expect(invoke(["upgrade", "2.0.0-beta.13", "--cwd", project.root])).rejects.toThrow();
        expect(project.files()).toEqual(files);
        expect(installs(project.commands())).toEqual([]);
    });

    it("refuses a release older than the installed one before changing any file", async () => {
        using project = createTemporaryProject({
            "package.json": manifest({ "@gtkx/react": `^${CLI_VERSION}` }, { "@gtkx/cli": `^${CLI_VERSION}` }),
            "pnpm-lock.yaml": "",
            "node_modules/@gtkx/react/package.json": JSON.stringify({ name: "@gtkx/react", version: CLI_VERSION }),
            "node_modules/@gtkx/cli/package.json": JSON.stringify({ name: "@gtkx/cli", version: CLI_VERSION }),
        });

        const files = project.files();
        await expect(invoke(["upgrade", "1.6.0", "--cwd", project.root])).rejects.toThrow();
        expect(project.files()).toEqual(files);
        expect(installs(project.commands())).toEqual([]);
    });

    it("moves a project whose GTKX packages brought in newer ones", async () => {
        using project = createTemporaryProject(
            {
                "package.json": manifest({ "@gtkx/react": "^2.1.0" }),
                "pnpm-lock.yaml": "",
                "node_modules/@gtkx/react/package.json": JSON.stringify({
                    name: "@gtkx/react",
                    version: "2.1.0",
                    dependencies: { "@gtkx/css": "^2.1.0" },
                }),
                "node_modules/@gtkx/css/package.json": JSON.stringify({ name: "@gtkx/css", version: "2.5.1" }),
            },
            { versions: ["2.1.0", "2.4.0", "2.5.1"] },
        );

        await invoke(["upgrade", "2.4.0", "--cwd", project.root]);
        expect(JSON.parse(project.read("node_modules/@gtkx/react/package.json"))).toHaveProperty("version", "2.4.0");
    });

    it("writes the exact version where a range would select a newer release", async () => {
        using project = createTemporaryProject(
            {
                "package.json": manifest(
                    { "@gtkx/css": "~2.2.0", "@gtkx/react": "^2.2.0", "@gtkx/runtime": ">=2.2.0" },
                    { "@gtkx/cli": "catalog:" },
                ),
                "pnpm-lock.yaml": "",
                "pnpm-workspace.yaml": 'catalog:\n  "@gtkx/cli": ^2.2.0\n',
            },
            { versions: ["2.2.0", "2.4.0", "2.5.1"] },
        );

        await invoke(["upgrade", "2.4.0", "--cwd", project.root]);

        expect(project.read("package.json")).toBe(
            manifest(
                { "@gtkx/css": "~2.4.0", "@gtkx/react": "2.4.0", "@gtkx/runtime": "2.4.0" },
                { "@gtkx/cli": "catalog:" },
            ),
        );

        expect(parse(project.read("pnpm-workspace.yaml"))).toHaveProperty("catalog", { "@gtkx/cli": "2.4.0" });
        expect(JSON.parse(project.read("node_modules/@gtkx/react/package.json"))).toHaveProperty("version", "2.4.0");
    });

    it.each(["npm@11.21.3", "pnpm@12.23.0", "yarn@1.22.22", "yarn@4.18.1"])(
        "puts back the files and packages of a %s project when the install leaves a GTKX package on another version",
        async (packageManager) => {
            using project = createTemporaryProject(
                {
                    "package.json": JSON.stringify({
                        name: "app",
                        packageManager,
                        dependencies: { "@gtkx/css": "2.2.0", "@gtkx/react": "2.2.0" },
                        resolutions: { "@gtkx/css": "2.2.0" },
                    }),
                    "yarn.lock": "{}",
                    "node_modules/@gtkx/css/package.json": JSON.stringify({ name: "@gtkx/css", version: "2.2.0" }),
                    "node_modules/@gtkx/react/package.json": JSON.stringify({ name: "@gtkx/react", version: "2.2.0" }),
                },
                { versions: ["2.2.0", "2.4.0"], yarnVersion: packageManager.replace("yarn@", "") },
            );

            const files = project.files();
            await expect(invoke(["upgrade", "2.4.0", "--cwd", project.root])).rejects.toThrow();
            expect(project.files()).toEqual(files);
        },
    );

    it.each([
        { outcome: "adds", packageManager: "yarn@1.22.22", isAdding: true },
        { outcome: "adds", packageManager: "yarn@4.18.1", isAdding: true },
        { outcome: "leaves out", packageManager: "pnpm@12.23.0", isAdding: false },
        { outcome: "leaves out", packageManager: "npm@11.21.3", isAdding: false },
    ])(
        "$outcome the missing peer dependencies of GTKX packages in a $packageManager project",
        async ({ packageManager, isAdding }) => {
            const before = {
                dependencies: { react: "^19.3.1", "@gtkx/animated": "^2.1.0" },
                devDependencies: { "@gtkx/testing": "^2.1.0" },
            };

            using project = createTemporaryProject(
                {
                    "package.json": JSON.stringify({
                        name: "studio",
                        private: true,
                        workspaces: ["app"],
                        packageManager,
                    }),
                    "pnpm-workspace.yaml": "packages:\n  - app\n",
                    "app/package.json": JSON.stringify({ name: "app", ...before }),
                },
                {
                    versions: ["2.1.0", "2.2.0"],
                    yarnVersion: packageManager.replace("yarn@", ""),
                    peers: {
                        "@gtkx/animated": { "@gtkx/react": "2.2.0", "@react-spring/core": "^10", react: "^19.3" },
                        "@gtkx/react": { "@gtkx/runtime": "2.2.0", "@types/react": "^19.3", react: "^19.3" },
                        "@gtkx/testing": { "@gtkx/react": "2.2.0", "@testing/peer": "^3", vitest: ">=5" },
                    },
                    optionalPeers: ["vitest"],
                },
            );

            await invoke(["upgrade", "2.2.0", "--cwd", project.root]);

            const added = isAdding
                ? {
                      dependencies: {
                          "@gtkx/react": "2.2.0",
                          "@gtkx/runtime": "2.2.0",
                          "@react-spring/core": "^10",
                          "@types/react": "^19.3",
                      },
                      devDependencies: { "@testing/peer": "^3" },
                  }
                : {};

            expect(JSON.parse(project.read("app/package.json"))).toEqual({
                name: "app",
                dependencies: { react: "^19.3.1", "@gtkx/animated": "^2.2.0", ...added.dependencies },
                devDependencies: { "@gtkx/testing": "^2.2.0", ...added.devDependencies },
            });
        },
    );

    describe.each(["npm@11.21.3", "pnpm@12.31.0", "yarn@1.22.22", "yarn@4.19.0"])("with %s", (packageManager) => {
        const [name = ""] = packageManager.split("@");
        const yarnVersion = packageManager.replace("yarn@", "");

        it.each(["2.13.0", "2.14.0"])(
            "moves the GTKX packages that a component library brings in to %s, without listing them",
            async (version) => {
                const before = {
                    name: "app",
                    packageManager,
                    dependencies: { "@gtkx/react": "2.12.0", gauges: "1.0.0" },
                };

                const locked = { version: "2.12.0" };

                using project = createTemporaryProject(
                    {
                        "package.json": JSON.stringify(before),
                        [LOCKFILES[name] ?? ""]: JSON.stringify(
                            name === "npm"
                                ? { packages: { "node_modules/@gtkx/animated": locked } }
                                : { "@gtkx/animated@npm:^2.10.0": locked },
                        ),
                        "node_modules/@gtkx/animated/package.json": JSON.stringify({
                            name: "@gtkx/animated",
                            ...locked,
                        }),
                        "node_modules/@gtkx/react/package.json": JSON.stringify({ name: "@gtkx/react", ...locked }),
                        "node_modules/gauges/package.json": JSON.stringify({
                            name: "gauges",
                            version: "1.0.0",
                            dependencies: { "@gtkx/animated": "^2.10.0" },
                        }),
                    },
                    {
                        versions: ["2.12.0", "2.13.0", "2.14.0"],
                        yarnVersion,
                        libraries: { gauges: { "@gtkx/animated": "^2.10.0" } },
                    },
                );

                await invoke(["upgrade", version, "--cwd", project.root]);

                expect(JSON.parse(project.read("node_modules/@gtkx/animated/package.json"))).toHaveProperty(
                    "version",
                    version,
                );

                expect(JSON.parse(project.read("package.json"))).toEqual({
                    ...before,
                    dependencies: { "@gtkx/react": version, gauges: "1.0.0" },
                });
            },
        );

        it("changes a lockfile that CI freezes", async () => {
            vi.stubEnv("CI", "true");

            using project = createTemporaryProject(
                {
                    "package.json": JSON.stringify({
                        name: "app",
                        packageManager,
                        dependencies: { "@gtkx/react": "2.12.0" },
                    }),
                },
                { versions: ["2.12.0", "2.13.0"], yarnVersion },
            );

            await invoke(["upgrade", "2.13.0", "--cwd", project.root]);

            expect(JSON.parse(project.read("node_modules/@gtkx/react/package.json"))).toHaveProperty(
                "version",
                "2.13.0",
            );
        });
    });

    it("adds @gtkx/glitter where Glitter is on without it, and leaves its version alone elsewhere", async () => {
        const app = (options: object, devDependencies: Record<string, string> = {}) => ({
            manifest: manifest({ "@gtkx/react": `^${CLI_VERSION}` }, devDependencies),
            config: JSON.stringify({ applicationId: "org.gtkx.example", codegen: false, ...options }),
        });

        const apps = {
            flag: app({ future: { v3UseGlitter: true } }),
            option: app({ glitter: true }),
            system: app({ glitter: false, future: { v3UseGlitter: true } }),
            listed: app({ glitter: true }, { "@gtkx/glitter": "~50.30.0" }),
            broken: app({ glitter: "50.38" }),
        };

        using project = createTemporaryProject({
            "package.json": JSON.stringify({ name: "studio", private: true }),
            "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
            ...Object.fromEntries(
                Object.entries(apps).flatMap(([name, { manifest, config }]) => [
                    [`apps/${name}/package.json`, manifest],
                    [`apps/${name}/gtkx.config.json`, config],
                ]),
            ),
        });

        const output = await invoke(["upgrade", "--cwd", project.root]);

        const glitterRanges = Object.keys(apps).map((name) => {
            const { devDependencies } = JSON.parse(project.read(`apps/${name}/package.json`)) as {
                devDependencies: Record<string, string>;
            };

            return [name, devDependencies["@gtkx/glitter"]];
        });

        expect(Object.fromEntries(glitterRanges)).toEqual({
            flag: GLITTER_RANGE,
            option: GLITTER_RANGE,
            system: undefined,
            listed: "~50.30.0",
            broken: undefined,
        });

        expect(output).toContain(join(project.root, "apps/broken"));

        expect(installs(project.commands())[0]).toEqual({
            name: "pnpm",
            cwd: project.root,
            args: ["install", "--no-frozen-lockfile"],
        });
    });

    it("upgrades the catalogs of a Yarn workspace", async () => {
        using project = createTemporaryProject(
            {
                "package.json": JSON.stringify({
                    name: "studio",
                    private: true,
                    workspaces: ["app"],
                    packageManager: "yarn@4.18.1",
                }),
                "app/package.json": manifest({ "@gtkx/react": "catalog:" }, { "@gtkx/cli": "catalog:gtkx" }),
                ".yarnrc.yml": [
                    "# GTKX packages move together",
                    "catalog:",
                    '  "@gtkx/react": 2.6.0',
                    "  react: ^19.3.0",
                    "catalogs:",
                    "  gtkx:",
                    '    "@gtkx/cli": ^2.6.0',
                    "",
                ].join("\n"),
                "yarn.lock": "",
            },
            { versions: ["2.6.0", "2.7.0"] },
        );

        await invoke(["upgrade", "2.7.0", "--cwd", project.root]);

        expect(parse(project.read(".yarnrc.yml"))).toEqual({
            catalog: { "@gtkx/react": "2.7.0", react: "^19.3.0" },
            catalogs: { gtkx: { "@gtkx/cli": "^2.7.0" } },
            npmPreapprovedPackages: ["@gtkx/*", "create-gtkx"],
        });

        expect(project.read(".yarnrc.yml")).toContain("# GTKX packages move together");

        expect(project.read("app/package.json")).toBe(
            manifest({ "@gtkx/react": "catalog:" }, { "@gtkx/cli": "catalog:gtkx" }),
        );
    });

    it.each(["@gtkx/cli", "@gtkx/forms"])(
        "leaves the project alone while the newest release lacks %s",
        async (unpublished) => {
            using project = createTemporaryProject(
                {
                    "package.json": manifest(
                        { "@gtkx/forms": `^${CLI_VERSION}`, "@gtkx/runtime": `^${CLI_VERSION}` },
                        { "@gtkx/cli": `^${CLI_VERSION}` },
                    ),
                    "package-lock.json": "{}",
                },
                { versions: [CLI_VERSION, NEWER_VERSION], unpublished: [unpublished] },
            );

            const files = project.files();
            await expect(invoke(["upgrade", "--cwd", project.root])).rejects.toThrow();
            expect(project.files()).toEqual(files);
            expect(installs(project.commands())).toEqual([]);
        },
    );

    it("moves to a complete release that is named while a newer one is being published", async () => {
        using project = createTemporaryProject(
            {
                "package.json": manifest({ "@gtkx/runtime": "^2.4.0" }, { "@gtkx/cli": "^2.4.0" }),
                "package-lock.json": "{}",
            },
            { versions: ["2.4.0", "2.5.1", "2.6.0"], unpublished: ["@gtkx/cli"] },
        );

        await invoke(["upgrade", "2.5.1", "--cwd", project.root]);
        expect(project.read("package.json")).toBe(manifest({ "@gtkx/runtime": "2.5.1" }, { "@gtkx/cli": "2.5.1" }));
    });

    it.each([
        {
            packageManager: "npm",
            files: {
                "package.json": JSON.stringify({ name: "studio", private: true, workspaces: ["packages/*"] }),
                "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": { name: "studio" } } }),
                ".npmrc": "registry=https://registry.example/\nmin-release-age-exclude[]=lodash",
            },
            settingsFile: ".npmrc",
            exempted: [
                "registry=https://registry.example/",
                "min-release-age-exclude[]=lodash",
                "min-release-age-exclude[]=@gtkx/*",
                "min-release-age-exclude[]=create-gtkx",
                "",
            ].join("\n"),
        },
        {
            packageManager: "pnpm",
            files: {
                "package.json": JSON.stringify({ name: "studio", private: true }),
                "pnpm-workspace.yaml": [
                    "packages:",
                    "  - packages/*",
                    "# Hold back fresh releases",
                    "minimumReleaseAge: 1440",
                    "minimumReleaseAgeExclude:",
                    "  - lodash",
                    "",
                ].join("\n"),
            },
            settingsFile: "pnpm-workspace.yaml",
            exempted: [
                "packages:",
                "  - packages/*",
                "# Hold back fresh releases",
                "minimumReleaseAge: 1440",
                "minimumReleaseAgeExclude:",
                "  - lodash",
                '  - "@gtkx/*"',
                "  - create-gtkx",
                "",
            ].join("\n"),
        },
        {
            packageManager: "yarn",
            files: {
                "package.json": JSON.stringify({
                    name: "studio",
                    private: true,
                    workspaces: ["packages/*"],
                    packageManager: "yarn@4.18.1",
                }),
                "yarn.lock": "",
                ".yarnrc.yml": "nodeLinker: node-modules\nnpmRegistryServer: https://registry.example/\n",
            },
            settingsFile: ".yarnrc.yml",
            exempted: [
                "nodeLinker: node-modules",
                "npmRegistryServer: https://registry.example/",
                "npmPreapprovedPackages:",
                '  - "@gtkx/*"',
                "  - create-gtkx",
                "",
            ].join("\n"),
        },
    ])(
        "exempts GTKX's packages from the $packageManager release-age gate at the workspace root before installing",
        async ({ files, settingsFile, exempted }) => {
            using project = createTemporaryProject({
                ...files,
                "packages/app/package.json": manifest({ "@gtkx/react": "^2.0.0-beta.11" }),
            });

            const output = await invoke(["upgrade", "2.0.0-beta.13", "--cwd", join(project.root, "packages/app")]);
            expect(project.read(settingsFile)).toBe(exempted);
            expect(existsSync(join(project.root, "packages/app", settingsFile))).toBe(false);
            const [install] = project.commands().filter(({ args }) => args[0] === "install");
            expect(install?.settings[settingsFile]).toBe(exempted);

            expect(output).toContain(
                `upgrade: ${settingsFile} exempts @gtkx/* and create-gtkx from the release-age gate`,
            );

            expect(output).toContain("GTKX packages are on 2.0.0-beta.13");
        },
    );

    it("leaves .yarnrc.yml alone when the project's Yarn predates npmPreapprovedPackages", async () => {
        const settings = "nodeLinker: node-modules\n";

        using project = createTemporaryProject(
            {
                "package.json": JSON.stringify({
                    ...JSON.parse(manifest({ "@gtkx/react": "^2.0.0-beta.11" })),
                    packageManager: "yarn@4.9.4",
                }),
                "yarn.lock": "",
                ".yarnrc.yml": settings,
            },
            { yarnVersion: "4.9.4" },
        );

        await invoke(["upgrade", "2.0.0-beta.13", "--cwd", project.root]);
        expect(project.read(".yarnrc.yml")).toBe(settings);
    });

    it.each([
        {
            packageManager: "npm",
            files: {
                "package.json": manifest({ "@gtkx/react": "^2.0.0-beta.11" }),
                "package-lock.json": `${JSON.stringify(
                    {
                        lockfileVersion: 3,
                        packages: {
                            "": { name: "app" },
                            "node_modules/@gtkx/react": { version: "2.0.0-beta.11" },
                        },
                    },
                    null,
                    2,
                )}\n`,
            },
        },
        {
            packageManager: "pnpm",
            files: {
                "package.json": manifest({ "@gtkx/react": "catalog:" }),
                "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
                "pnpm-workspace.yaml": 'catalog:\n  "@gtkx/react": ^2.0.0-beta.11\nminimumReleaseAge: 1440\n',
            },
        },
        {
            packageManager: "yarn",
            files: {
                "package.json": `${JSON.stringify({ ...JSON.parse(manifest({ "@gtkx/react": "^2.0.0-beta.11" })), packageManager: "yarn@4.18.1" }, null, 2)}\n`,
                "yarn.lock": "# yarn lockfile\n",
                ".yarnrc.yml": "nodeLinker: node-modules\n",
            },
        },
    ])("puts back the $packageManager project's files as they were when the install fails", async ({ files }) => {
        using project = createTemporaryProject(files, { isInstallFailing: true });
        await expect(invoke(["upgrade", "2.0.0-beta.13", "--cwd", project.root])).rejects.toThrow();

        for (const [path, content] of Object.entries(files)) {
            expect(project.read(path)).toBe(content);
        }

        for (const path of SETTINGS_FILES.filter((file) => !Object.hasOwn(files, file))) {
            expect(existsSync(join(project.root, path))).toBe(false);
        }
    });

    it("moves to the stable release once it supersedes the project's own release", async () => {
        const stable = inc(CLI_VERSION, "patch") ?? CLI_VERSION;

        using project = createTemporaryProject(
            { "package.json": manifest({ "@gtkx/react": `^${CLI_VERSION}` }), "package-lock.json": "{}" },
            { latest: stable },
        );

        await invoke(["upgrade", "--cwd", project.root]);
        expect(stable).not.toBe(CLI_VERSION);
        expect(project.read("package.json")).toBe(manifest({ "@gtkx/react": `^${stable}` }));
    });

    it("leaves the project untouched when the registry has no such release", async () => {
        const original = manifest({ "@gtkx/react": "^2.0.0-beta.11" });
        using project = createTemporaryProject({ "package.json": original, "package-lock.json": "{}" });
        await expect(invoke(["upgrade", "2.0.0-beta.99", "--cwd", project.root])).rejects.toThrow();
        expect(project.read("package.json")).toBe(original);
        expect(installs(project.commands())).toEqual([]);
    });
});

describe("GTKX version skew", () => {
    it("warns when the project's GTKX packages are installed at different versions", async () => {
        using project = createProject();

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                dependencies: { "@gtkx/cli": "^2.0.0", "@gtkx/i18n": "^2.0.0", "@gtkx/react": "^2.0.0" },
            }),
        );

        expect(await invoke(["build", "--cwd", project.root])).not.toContain("gtkx upgrade");
        rmSync(join(project.root, "node_modules/@gtkx/i18n"));

        project.write(
            "node_modules/@gtkx/i18n/package.json",
            JSON.stringify({ name: "@gtkx/i18n", version: "2.0.0-beta.11" }),
        );

        const output = await invoke(["build", "--cwd", project.root]);
        expect(output).toContain("@gtkx/i18n");
        expect(output).toContain("gtkx upgrade");
    });

    it("warns when a workspace package the project depends on resolves other GTKX versions", async () => {
        using project = createProject();

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                dependencies: { "@example/charts": "*", "@gtkx/cli": "^2.0.0", "@gtkx/react": "^2.0.0" },
            }),
        );

        project.write(
            "packages/charts/package.json",
            JSON.stringify({
                name: "@example/charts",
                version: "0.0.1",
                peerDependencies: { "@gtkx/cairo": "^2.0.0" },
            }),
        );

        mkdirSync(join(project.root, "node_modules/@example"));
        symlinkSync("../../packages/charts", join(project.root, "node_modules/@example/charts"), "dir");
        expect(await invoke(["build", "--cwd", project.root])).not.toContain("gtkx upgrade");

        project.write(
            "packages/charts/node_modules/@gtkx/cairo/package.json",
            JSON.stringify({ name: "@gtkx/cairo", version: "2.0.0-beta.11" }),
        );

        const output = await invoke(["build", "--cwd", project.root]);
        expect(output).toContain("@gtkx/cairo 2.0.0-beta.11");
        expect(output).toContain("gtkx upgrade");
    });

    it("warns when an installed library brings in other GTKX versions", async () => {
        using project = createProject();

        project.write(
            "package.json",
            JSON.stringify({
                name: "cli-example",
                version: "1.0.0",
                type: "module",
                dependencies: { "@example/dashboard": "^1.0.0", "@gtkx/cli": "^2.0.0", "@gtkx/react": "^2.0.0" },
            }),
        );

        project.write(
            "node_modules/@example/dashboard/package.json",
            JSON.stringify({
                name: "@example/dashboard",
                version: "1.0.0",
                dependencies: { "@example/charts": "^1.0.0" },
                peerDependencies: { "@gtkx/react": "^2.0.0" },
            }),
        );

        project.write(
            "node_modules/@example/charts/package.json",
            JSON.stringify({
                name: "@example/charts",
                version: "1.0.0",
                peerDependencies: { "@gtkx/cairo": "^2.0.0" },
            }),
        );

        expect(await invoke(["build", "--cwd", project.root])).not.toContain("gtkx upgrade");

        project.write(
            "node_modules/@example/charts/node_modules/@gtkx/cairo/package.json",
            JSON.stringify({ name: "@gtkx/cairo", version: "2.0.0-beta.11" }),
        );

        const output = await invoke(["build", "--cwd", project.root]);
        expect(output).toContain("@gtkx/cairo 2.0.0-beta.11");
        expect(output).toContain("gtkx upgrade");
    });
});

describe("gtkx dev release notice", () => {
    const QUIET_PERIOD_MS = 2000;
    const DAY_MS = 24 * 60 * 60 * 1000;

    const createDevProject = (config: Record<string, unknown>, registry: RegistryOptions) => {
        const project = createProject(config);
        const home = mkdtempDisposableSync(join(tmpdir(), "gtkx-cli-notice-"));
        const state = join(home.path, "state");
        const readyPath = join(project.root, "ready.txt");
        project.write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
        writeWidgetApp(project, readyPath, "export const Content = () => null;");
        vi.stubEnv("XDG_STATE_HOME", state);
        vi.stubEnv("CI", undefined);
        vi.stubEnv("GITHUB_ACTIONS", undefined);
        const packageManagers = createPackageManagers(home.path, registry);

        return {
            start: async (hasTerminal = true) => {
                rmSync(readyPath, { force: true });
                const session = startDevSession(project.root, { hasTerminal });
                await expect.poll(() => existsSync(readyPath)).toBe(true);

                return session;
            },
            queries: () => packageManagers.commands().filter(({ args }) => args.includes("view")).length,
            answer: packageManagers.answer,
            age: (milliseconds: number) => {
                const time = new Date(Date.now() - milliseconds);

                for (const entry of readdirSync(state, { recursive: true, encoding: "utf8" })) {
                    utimesSync(join(state, entry), time, time);
                }
            },
            [Symbol.dispose]: () => {
                project[Symbol.dispose]();
                home[Symbol.dispose]();
            },
        };
    };

    it("announces a newer release once a day, after the app has started", async () => {
        using project = createDevProject({}, { latest: NEWER_VERSION, isAnswerHeld: true });
        const first = await project.start();
        await expect.poll(project.queries).toBe(1);
        expect(first.output()).not.toContain(NEWER_VERSION);
        project.answer();
        await expect.poll(first.output).toContain(NEWER_VERSION);
        expect(first.output()).toContain("gtkx upgrade");
        await first.stop();
        const second = await project.start();
        await setTimeout(QUIET_PERIOD_MS);
        await second.stop();
        expect(project.queries()).toBe(1);
        expect(second.output()).not.toContain("gtkx upgrade");
        project.age(DAY_MS);
        const third = await project.start();
        await expect.poll(third.output).toContain(NEWER_VERSION);
        await third.stop();
        expect(project.queries()).toBe(2);
    });

    it.each([
        { scenario: "the project is on the newest release", registry: { latest: STABLE_VERSION }, queries: 1 },
        {
            scenario: "the registry cannot be reached",
            registry: { latest: NEWER_VERSION, isReachable: false },
            queries: 1,
        },
        {
            scenario: "the session stops before the registry answers",
            registry: { latest: NEWER_VERSION, isAnswerHeld: true },
            queries: 1,
        },
        { scenario: "updateNotifier is false", config: { updateNotifier: false }, queries: 0 },
        { scenario: "it runs in CI", env: { CI: "true" }, queries: 0 },
        { scenario: "it runs without a terminal", hasTerminal: false, queries: 0 },
    ])(
        "stays silent when $scenario",
        async ({ registry = { latest: NEWER_VERSION }, config = {}, env = {}, hasTerminal = true, queries }) => {
            using project = createDevProject(config, registry);

            for (const [name, value] of Object.entries(env)) {
                vi.stubEnv(name, value);
            }

            const session = await project.start(hasTerminal);
            await expect.poll(project.queries).toBe(queries);
            await setTimeout(QUIET_PERIOD_MS);
            await session.stop();
            expect(project.queries()).toBe(queries);
            expect(session.output()).not.toContain("gtkx upgrade");
            expect(session.output()).not.toContain("ENOTFOUND");
        },
    );
});
