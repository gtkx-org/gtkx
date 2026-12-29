import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCommand } from "../dist/command.js";
import { invoke, stopWhenTestEnds } from "./invoke.js";
import { createProject } from "./project.js";

const runCli = (root: string, args: string[], cwd = root) => {
    const runtime = join(root, "runtime");
    mkdirSync(runtime, { recursive: true, mode: 0o700 });

    return spawnSync(process.execPath, [join(root, "node_modules/@gtkx/cli/bin/gtkx.js"), ...args], {
        cwd,
        env: { ...process.env, NO_COLOR: "1", XDG_RUNTIME_DIR: runtime, GTKX_MCP_SOCKET_PATH: undefined },
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
        timeout: 30_000,
    });
};

const writeEntries = (cache: string, count: number) => {
    mkdirSync(cache, { recursive: true });

    for (let entry = 0; entry < count; entry += 1) {
        writeFileSync(join(cache, String(entry)), "");
    }
};

const listMcpTools = async (root: string, args: string[]) => {
    const controller = new AbortController();
    const socketPath = join(root, "mcp.sock");
    const [clientTransport, transport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "command-test", version: "1.0.0" });

    try {
        await invoke(
            ["mcp", "--cwd", root, ...args],
            createCommand({ signal: controller.signal, transport, socketPath }),
        );

        await client.connect(clientTransport);

        return (await client.listTools()).tools.map((tool) => tool.name);
    } finally {
        controller.abort();
        await client.close();
        await expect.poll(() => existsSync(socketPath)).toBe(false);
    }
};

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("CLI commands", () => {
    it("rejects arguments after -- for commands that start no application", async () => {
        using project = createProject();

        await expect(
            invoke(["build", "--cwd", project.root], createCommand({ applicationArgs: ["--out", "build/helper"] })),
        ).rejects.toThrow();

        expect(existsSync(join(project.root, "dist"))).toBe(false);
    });

    it("rejects options a command does not define", async () => {
        using project = createProject();
        await expect(invoke(["deploy", "--cwd", project.root, "--targets=deb", "--print-manifests"])).rejects.toThrow();
        await expect(invoke(["build", "--cwd", project.root, "--outt", "dist-x"])).rejects.toThrow();

        await expect(
            invoke(["mcp", "init", "--cwd", project.root, "--client", "claude", "--global"]),
        ).rejects.toThrow();

        await expect(invoke(["dev", "--cwd", project.root, "--headles", "notes.txt"])).rejects.toThrow();
        expect(readdirSync(project.root).toSorted()).toEqual(["gtkx.config.ts", "node_modules", "package.json", "src"]);
    });

    it.each([
        ["codegen", ["nonsense"], {}],
        ["build", ["src/index.ts", "src/other.ts"], {}],
        ["mcp", ["init", "--client", "vscode", "notes.txt"], {}],
        ["docs", ["website/reference"], { codegen: true }],
    ])("rejects an argument gtkx %s does not take", async (name, args, config) => {
        using project = createProject(config);
        project.write("src/other.ts", "");
        await expect(invoke([name, ...args, "--cwd", project.root])).rejects.toThrow();
        expect(readdirSync(project.root).toSorted()).toEqual(["gtkx.config.ts", "node_modules", "package.json", "src"]);
    });

    it.each([
        ["build", "gtkx.config.ts"],
        ["storybook", ".storybook/main.ts"],
    ])("makes gtkx %s name the file and line of an error in %s", (name, path) => {
        using project = createProject();
        project.write(path, "export default {\n    stories: []\n    exclude: [],\n};\n");
        const { status, stderr } = runCli(project.root, [name]);
        expect(status).toBe(1);
        expect(stderr).toContain(`${join(realpathSync(project.root), path)}:3`);
    });

    it("accepts the spellings of defined options and rejects a stray entry", async () => {
        using project = createProject();
        vi.stubEnv("XDG_CACHE_HOME", project.root);
        project.write("notes.txt", "");
        await invoke(["cleanup", "--dryRun", "--no-dry-run"]);
        await expect(invoke(["dev", "--cwd", project.root, "notes.txt", "--", "--anything"])).rejects.toThrow();
        await expect(invoke(["build", "--cwd", project.root, "notes.txt"])).rejects.toThrow();
    });

    it.each(["dev", "deploy"])("requires an application ID to %s a project", async (name) => {
        using project = createProject();
        project.write("gtkx.config.ts", `export default ${JSON.stringify({ codegen: false })};`);
        await expect(invoke([name, "--cwd", project.root])).rejects.toThrow();
    });

    it("creates a project through the gtkx create alias", async () => {
        using project = createProject();
        const target = join(project.root, "created");
        await invoke(["create", target, "--no-interactive", "--skip-install", "--application-id", "org.gtkx.created"]);
        expect(JSON.parse(readFileSync(join(target, "package.json"), "utf8"))).toHaveProperty("name", "created");
    });

    it("previews and removes compile caches without touching unrelated directories", async () => {
        using project = createProject();
        vi.stubEnv("XDG_CACHE_HOME", project.root);

        const caches = ["v0.0.0-x64-old", `v${process.versions.node}-${process.arch}-current`].map((name) =>
            join(project.root, "gtkx/compile-cache", name),
        );

        for (const cache of caches) {
            mkdirSync(cache, { recursive: true });
        }

        project.write("unrelated/keep.txt", "keep");
        await invoke(["cleanup", "--dry-run"]);
        expect(caches.every(existsSync)).toBe(true);
        await invoke(["cleanup"]);
        expect(caches.some(existsSync)).toBe(false);
        expect(existsSync(join(project.root, "unrelated/keep.txt"))).toBe(true);
    });

    it("removes a compile cache that a running process still writes to", async () => {
        using project = createProject();
        vi.stubEnv("XDG_CACHE_HOME", project.root);
        const cache = join(project.root, "gtkx/compile-cache/v0.0.0-x64-current");
        writeEntries(cache, 2000);

        const script = `
            const { writeFileSync } = require("node:fs");
            process.stdout.write("ready");
            for (let entry = 0; ; entry += 1) {
                writeFileSync(${JSON.stringify(join(cache, "written-"))} + entry, "");
            }
        `;

        const writer = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
        stopWhenTestEnds(writer);
        await once(writer.stdout, "data");
        await invoke(["cleanup"]);
        expect(existsSync(cache)).toBe(false);
    });

    it.each([
        { entries: 10, isKept: true },
        { entries: 10_001, isKept: false },
    ])("bounds the compile cache that all projects share, which holds $entries entries", ({ entries, isKept }) => {
        using project = createProject();
        vi.stubEnv("XDG_CACHE_HOME", project.root);
        vi.stubEnv("NODE_DISABLE_COMPILE_CACHE", undefined);
        const cache = join(project.root, "gtkx/compile-cache/v0.0.0-x64-other");
        writeEntries(cache, entries);
        expect(runCli(project.root, ["--version"]).status).toBe(0);
        expect(existsSync(cache)).toBe(isKept);
        expect(readdirSync(dirname(cache))).toHaveLength(isKept ? 2 : 1);
    });

    it("writes nothing to the developer's compile cache when a test runs a command", () => {
        using project = createProject();
        vi.stubEnv("XDG_CACHE_HOME", project.root);
        expect(runCli(project.root, ["--version"]).status).toBe(0);
        expect(existsSync(join(project.root, "gtkx/compile-cache"))).toBe(false);
    });

    it("writes editor MCP configuration and preserves other registered servers", async () => {
        using project = createProject();

        project.write(
            ".mcp.json",
            '{"mcpServers":{"other":{"command":"other"},"gtkx":{"command":"npx","args":["gtkx","mcp"]}}}',
        );

        await invoke(["mcp", "init", "--cwd", project.root, "--client", "claude"]);

        expect(JSON.parse(readFileSync(join(project.root, ".mcp.json"), "utf8"))).toEqual({
            mcpServers: { other: { command: "other" }, gtkx: { command: "npx", args: ["--no", "gtkx", "mcp"] } },
        });

        await expect(invoke(["mcp", "init", "--cwd", project.root, "--client", "missing"])).rejects.toThrow();
    });

    it("prints the full command in a nested command's usage line", () => {
        using project = createProject();
        const { stdout } = runCli(project.root, ["mcp", "init", "--help"]);
        expect(stdout).toMatch(/^USAGE gtkx mcp init /m);
    });

    it("marks the subcommands of a command that also runs on its own as optional in its usage line", () => {
        using project = createProject();
        const { stdout } = runCli(project.root, ["mcp", "--help"]);
        expect(stdout).toMatch(/^USAGE gtkx mcp \[OPTIONS\] \[init\]$/m);
    });

    it("reports an error of a nested command without a stack trace", () => {
        using project = createProject();
        const { status, stderr } = runCli(project.root, ["mcp", "init", "--cwd", project.root, "--client", "missing"]);
        expect(status).toBe(1);
        expect(stderr).not.toMatch(/^\s+at /m);
    });

    it.each([
        ["the subcommand declares", (root: string) => ["--cwd", root, "init", "--client", "vscode"]],
        ["only the command declares", (root: string) => ["--read-only", "init", "--cwd", root, "--client", "vscode"]],
    ])("refuses an option %s before a subcommand's name without running either command", (_, args) => {
        using project = createProject();
        const elsewhere = join(project.root, "elsewhere");
        mkdirSync(elsewhere);
        const { status } = runCli(project.root, ["mcp", ...args(project.root)], elsewhere);
        expect(status).toBe(1);
        expect(existsSync(join(elsewhere, ".vscode"))).toBe(false);
        expect(existsSync(join(project.root, ".vscode"))).toBe(false);
        expect(readdirSync(join(project.root, "runtime"))).toEqual([]);
    });

    it("rejects application arguments after a subcommand before the subcommand runs", () => {
        using project = createProject();

        const { status } = runCli(project.root, [
            "mcp",
            "init",
            "--cwd",
            project.root,
            "--client",
            "vscode",
            "--",
            "notes.txt",
        ]);

        expect(status).toBe(1);
        expect(existsSync(join(project.root, ".vscode"))).toBe(false);
    });

    it("keeps an editor MCP configuration's indentation and prints the server for one with comments", async () => {
        using project = createProject();
        const path = join(project.root, ".vscode/mcp.json");
        const init = () => invoke(["mcp", "init", "--cwd", project.root, "--client", "vscode"]);
        const commented = '{\n\t// Team servers\n\t"servers": {}\n}\n';
        project.write(".vscode/mcp.json", commented);
        const output = await init();
        expect(readFileSync(path, "utf8")).toBe(commented);
        expect(output).toContain('"gtkx": {');
        project.write(".vscode/mcp.json", '{\n\t"servers": {}\n}\n');
        await init();

        expect(readFileSync(path, "utf8")).toBe(
            `${JSON.stringify({ servers: { gtkx: { type: "stdio", command: "npx", args: ["--no", "gtkx", "mcp"] } } }, null, "\t")}\n`,
        );
    });

    it("writes the Codex server into the project's .codex/config.toml and preserves other servers", async () => {
        using project = createProject();
        const path = join(project.root, ".codex/config.toml");
        const table = '[mcp_servers.gtkx]\ncommand = "npx"\nargs = ["--no","gtkx","mcp"]\n';
        const other = '[mcp_servers.other]\ncommand = "other"\n';
        const init = () => invoke(["mcp", "init", "--cwd", project.root, "--client", "codex"]);
        await init();
        expect(readFileSync(path, "utf8")).toBe(table);
        await init();
        expect(readFileSync(path, "utf8")).toBe(table);
        project.write(".codex/config.toml", `model = "o3"\n\n${other}`);
        await init();
        expect(readFileSync(path, "utf8")).toBe(`model = "o3"\n\n${other}\n${table}`);
        project.write(".codex/config.toml", `[mcp_servers.gtkx]\ncommand = "npx"\nargs = ["gtkx", "mcp"]\n\n${other}`);
        await init();
        expect(readFileSync(path, "utf8")).toBe(`${table}\n${other}`);
    });

    it("prints the Codex server when .codex/config.toml declares it in a form it cannot edit", async () => {
        using project = createProject();
        const path = join(project.root, ".codex/config.toml");

        const sources = [
            '[mcp_servers]\ngtkx = { command = "gtkx-mcp" }\n',
            '[mcp_servers.gtkx]\ncommand = "npx"\nargs = [\n    "gtkx",\n    "mcp",\n]\n',
            '[mcp_servers.gtkx.env]\nNODE_ENV = "development"\n',
            'mcp_servers = { other = { command = "other" } }\n',
        ];

        for (const source of sources) {
            project.write(".codex/config.toml", source);
            const output = await invoke(["mcp", "init", "--cwd", project.root, "--client", "codex"]);
            expect(readFileSync(path, "utf8")).toBe(source);
            expect(output).toContain('args = ["--no","gtkx","mcp"]');
        }
    });

    it("runs an MCP server with parsed tool restrictions", async () => {
        using project = createProject();
        const tools = await listMcpTools(project.root, ["--read-only"]);
        expect(tools).toContain("gtkx_get_widget_tree");
        expect(tools).not.toContain("gtkx_click");
    });

    it("registers the tools of every --tools option", async () => {
        using project = createProject();
        const tools = await listMcpTools(project.root, ["--tools", "gtkx_click", "--tools=gtkx_get_widget_tree"]);
        expect(tools.toSorted()).toEqual(["gtkx_click", "gtkx_get_widget_tree"]);
    });

    it.each(["dev", "storybook"])("validates %s headless arguments before starting a session", async (name) => {
        using project = createProject();
        const controller = new AbortController();

        await expect(
            invoke([name, "--cwd", project.root, "--size", "640x480"], createCommand({ signal: controller.signal })),
        ).rejects.toThrow();
    });
});
