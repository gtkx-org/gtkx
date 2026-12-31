import { createMcpServer } from "@gtkx/mcp/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { runCommand } from "citty";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { stdout, stderr } from "test-console";
import { expect, onTestFinished, vi } from "vitest";
import { createCommand } from "../dist/command.js";
import { createProject, linkWorkspaceBindings } from "./project.js";

type Session = { name: string; args?: string[]; applicationArgs?: string[] };

const installedTool = (tool: string): string =>
    execFileSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim();

const invoke = async (args: string[], selected = createCommand()) => {
    let output = "";
    let errors = "";

    await stderr.inspectAsync(async (chunks) => {
        await stdout.inspectAsync(async (messages) => {
            await runCommand(selected, { rawArgs: args });
            output = messages.join("");
        });

        errors = chunks.join("");
    });

    return output + errors;
};

const projectCommand = async (root: string): Promise<typeof createCommand> => {
    const manifest = createRequire(join(root, "package.json")).resolve("@gtkx/cli/package.json");
    const command = join(dirname(manifest), "dist/command.js");
    const cli = (await import(pathToFileURL(command).href)) as typeof import("../dist/command.js");

    return cli.createCommand;
};

const withSession = async (session: string | Session, root: string, readyPath: string, verify: () => Promise<void>) => {
    const {
        name,
        args = [],
        applicationArgs = [],
    }: Session = typeof session === "string" ? { name: session } : session;

    const controller = new AbortController();
    const createProjectCommand = await projectCommand(root);

    const running = invoke(
        [name, "--cwd", root, "--headless", "--size", "640x480", ...args],
        createProjectCommand({ signal: controller.signal, applicationArgs }),
    );

    onTestFinished(async () => {
        controller.abort();

        await running.catch((error: unknown) => {
            if (error !== controller.signal.reason) {
                throw error;
            }
        });
    });

    let output: string;

    try {
        await Promise.race([
            expect.poll(() => statSync(readyPath, { throwIfNoEntry: false })?.size ?? 0).toBeGreaterThan(0),
            running.then(() => {
                throw new Error("Session ended before loading the application");
            }),
        ]);

        await verify();
    } finally {
        controller.abort();
        output = await running;
    }

    return output;
};

const stopWhenTestEnds = (session: ChildProcess, interrupt = () => session.kill("SIGTERM")): (() => Promise<void>) => {
    const exited = once(session, "exit");

    const stop = async () => {
        if (session.exitCode === null && session.signalCode === null) {
            interrupt();
        }

        await exited;
    };

    onTestFinished(stop);

    return stop;
};

const startDevSession = (
    root: string,
    { hasTerminal = false, name = "dev" }: { hasTerminal?: boolean; name?: "dev" | "storybook" } = {},
) => {
    const args = [join(root, "node_modules/@gtkx/cli/bin/gtkx.js"), name, "--headless", "--size", "640x480"];
    const command = [process.execPath, ...args].map((part) => JSON.stringify(part)).join(" ");

    const session = spawn(
        hasTerminal ? "script" : process.execPath,
        hasTerminal ? ["--quiet", "--flush", "--return", "--command", command, "/dev/null"] : args,
        {
            cwd: root,
            env: {
                ...Object.fromEntries(
                    Object.entries(process.env).filter(([name]) => !name.startsWith("VITEST") && name !== "DISPLAY"),
                ),
                SHELL: "/bin/sh",
            },
        },
    );

    let output = "";
    session.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    session.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    const stop = hasTerminal ? stopWhenTestEnds(session, () => session.stdin.write("\x03")) : stopWhenTestEnds(session);

    const closeOutput = () => {
        session.stdout.destroy();
        session.stderr.destroy();
    };

    return { output: () => output, closeOutput, stop };
};

const withMcpClient = async (root: string, run: (client: Client) => Promise<void>) => {
    const socketPath = join(root, "mcp.sock");
    vi.stubEnv("GTKX_MCP_SOCKET_PATH", socketPath);
    const [clientTransport, transport] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer({ transport, socketPath, version: "1.0.0", cwd: root });
    const client = new Client({ name: "cli-test", version: "1.0.0" });

    try {
        await server.start();
        await client.connect(clientTransport);
        await run(client);
    } finally {
        await client.close();
        await server.stop();
    }
};

const callTool = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
    const text = result.content.map((content) => (content.type === "text" ? content.text : "")).join("\n");

    return { isError: result.isError === true, text };
};

const writeWidgetApp = (project: ReturnType<typeof createProject>, readyPath: string, content: string) => {
    linkWorkspaceBindings(project.root);
    project.write("src/content.tsx", content);

    project.write(
        "src/index.tsx",
        `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
        import { createRoot } from "@gtkx/react";
        import { writeFileSync } from "node:fs";
        import { useEffect } from "react";
        import { Content } from "./content.tsx";
        const Ready = () => {
            useEffect(() => writeFileSync(${JSON.stringify(readyPath)}, "ready"), []);
            return null;
        };
        createRoot().render(
            <AdwApplication applicationId="org.gtkx.example">
                <AdwApplicationWindow><Ready /><Content /></AdwApplicationWindow>
            </AdwApplication>
        );`,
    );
};

const queryWidgets = async (client: Client, query: Record<string, unknown>) => {
    const { text } = await callTool(client, "gtkx_query_widgets", query);

    return (JSON.parse(text) as { widgets: { id: string; type: string; name: string | null; text: string | null }[] })
        .widgets;
};

export {
    callTool,
    installedTool,
    invoke,
    queryWidgets,
    startDevSession,
    stopWhenTestEnds,
    withMcpClient,
    withSession,
    writeWidgetApp,
};
