import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import { CallToolResultSchema, type JSONRPCMessage, LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ProtocolConnection } from "../src/internal.js";
import { createMcpServer, type CreateMcpServerOptions } from "../src/server.js";

const REFERENCE_TIMEOUT_MS = 600_000;
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;
const serverFixture = fileURLToPath(new URL("./fixtures/server.ts", import.meta.url));
const blockingConfig = "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); export default {};";

const openServer = async (options: Partial<CreateMcpServerOptions> = {}) => {
    const directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-mcp-test-"));
    const socketPath = join(directory.path, "app.sock");
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    const server = createMcpServer({
        version: "0.0.0",
        socketPath,
        cwd: directory.path,
        ...options,
        transport: serverTransport,
    });

    const client = new Client({ name: "integration", version: "1.0.0" });

    try {
        await server.start();
        await client.connect(clientTransport);
    } catch (error) {
        await server.stop();
        directory[Symbol.dispose]();
        throw error;
    }

    return {
        client,
        server,
        socketPath,
        root: directory.path,
        async [Symbol.asyncDispose]() {
            await client.close();
            await server.stop();
            directory[Symbol.dispose]();
        },
    };
};

const textResult = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = CallToolResultSchema.parse(
        await client.callTool({ name, arguments: args }, undefined, { timeout: REFERENCE_TIMEOUT_MS }),
    );

    expect(result).not.toMatchObject({ isError: true });

    return result.content
        .filter((content) => content.type === "text")
        .map((content) => content.text)
        .join("\n");
};

describe("MCP server", () => {
    it("negotiates tools and removes its socket after an idempotent stop", async () => {
        await using session = await openServer();

        expect((await session.client.listTools()).tools.map((tool) => tool.name)).toEqual(
            expect.arrayContaining(["gtkx_list_apps", "gtkx_get_widget_tree", "gtkx_click", "gtkx_get_api_docs"]),
        );

        expect(JSON.parse(await textResult(session.client, "gtkx_list_apps"))).toEqual([]);
        expect(existsSync(session.socketPath)).toBe(true);
        await session.server.stop();
        await session.server.stop();
        expect(existsSync(session.socketPath)).toBe(false);
        await expect(session.server.start()).rejects.toThrow();
    });

    it("registers an application over a real socket and routes requests through the SDK", async () => {
        await using session = await openServer();
        const socket = createConnection(session.socketPath);
        await once(socket, "connect");

        const connection = ProtocolConnection.fromSocket(socket, {
            onClose: () => undefined,
            onError: () => undefined,
        });

        connection.fallbackRequestHandler = (request) => {
            if (request.method === "app.getWindows") {
                return Promise.resolve({ windows: [{ id: "window", title: "Example" }] });
            }

            if (request.method === "widget.getTree") {
                return Promise.resolve({ tree: "Application > Button" });
            }

            if (request.method === "widget.dragAndDrop" && request.params?.hold === true) {
                return Promise.resolve({ success: true, isHeld: true });
            }

            return Promise.resolve({ clicked: request.params?.widgetId });
        };

        try {
            await connection.send("app.register", { applicationId: "org.gtkx.test", pid: process.pid });

            expect(JSON.parse(await textResult(session.client, "gtkx_list_apps"))).toEqual([
                expect.objectContaining({
                    applicationId: "org.gtkx.test",
                    windows: [{ id: "window", title: "Example" }],
                }),
            ]);

            expect(await textResult(session.client, "gtkx_get_widget_tree")).toBe("Application > Button");
            expect(await textResult(session.client, "gtkx_click", { widgetId: "button" })).toBe("Clicked");
            expect(await textResult(session.client, "gtkx_hover", { widgetId: "button", x: 3, y: 4 })).toBe("Hovered");
            expect(await textResult(session.client, "gtkx_drag", { widgetId: "button", dx: 4, dy: 2 })).toBe("Dragged");
            expect(await textResult(session.client, "gtkx_scroll", { widgetId: "button", y: 40 })).toBe("Scrolled");
            expect(await textResult(session.client, "gtkx_zoom", { widgetId: "button", scale: 2 })).toBe("Zoomed");
            expect(await textResult(session.client, "gtkx_rotate", { widgetId: "button", angle: 1 })).toBe("Rotated");
            expect(await textResult(session.client, "gtkx_long_press", { widgetId: "button" })).toBe("Long-pressed");

            expect(
                await textResult(session.client, "gtkx_swipe", { widgetId: "button", velocityX: 9, velocityY: 0 }),
            ).toBe("Swiped");

            expect(
                await textResult(session.client, "gtkx_drag_and_drop", {
                    sourceWidgetId: "button",
                    targetWidgetId: "label",
                }),
            ).toBe("Dragged and dropped");

            expect(
                await textResult(session.client, "gtkx_drag_and_drop", {
                    sourceWidgetId: "button",
                    targetWidgetId: "label",
                    hold: true,
                }),
            ).not.toBe("Dragged and dropped");

            expect(await textResult(session.client, "gtkx_drag_and_drop", { targetWidgetId: "label" })).toBe(
                "Dragged and dropped",
            );

            expect(
                await textResult(session.client, "gtkx_pointer", { widgetId: "button", input: "[MouseRight]" }),
            ).toBe("Applied [MouseRight]");

            await connection.send("app.unregister");
            expect(JSON.parse(await textResult(session.client, "gtkx_list_apps"))).toEqual([]);
        } finally {
            await connection.close();
        }
    });

    it("says when nothing on the target handled a click, a key press or a scroll", async () => {
        await using session = await openServer();
        const socket = createConnection(session.socketPath);
        await once(socket, "connect");

        const connection = ProtocolConnection.fromSocket(socket, {
            onClose: () => undefined,
            onError: () => undefined,
        });

        connection.fallbackRequestHandler = (request) => {
            const isHandled = request.params?.widgetId === "button";

            if (request.method === "widget.click" || request.method === "widget.scroll") {
                return Promise.resolve({ success: true, isHandled });
            }

            return Promise.resolve({ success: true, unhandledKeys: isHandled ? [] : ["{Space}", "a"] });
        };

        try {
            await connection.send("app.register", { applicationId: "org.gtkx.test", pid: process.pid });
            expect(await textResult(session.client, "gtkx_click", { widgetId: "button" })).toBe("Clicked");

            expect(await textResult(session.client, "gtkx_press_keys", { widgetId: "button", keys: " " })).toBe(
                "Pressed keys",
            );

            const click = await textResult(session.client, "gtkx_click", { widgetId: "swatch" });
            expect(click).not.toBe("Clicked");
            expect(click).toContain("gtkx_press_keys");
            const keys = await textResult(session.client, "gtkx_press_keys", { widgetId: "label", keys: " a" });
            expect(keys).not.toBe("Pressed keys");
            expect(keys).toContain("{Space}, a");
            expect(keys).toContain("v3RealKeyEvents");
            expect(await textResult(session.client, "gtkx_scroll", { widgetId: "button", y: 1 })).toBe("Scrolled");
            expect(await textResult(session.client, "gtkx_scroll", { widgetId: "list", y: 1 })).not.toBe("Scrolled");
        } finally {
            await connection.close();
        }
    });

    it("says the value a slider moved to, and that it differs from the one asked for when the app rounds it", async () => {
        await using session = await openServer();
        const socket = createConnection(session.socketPath);
        await once(socket, "connect");

        const connection = ProtocolConnection.fromSocket(socket, {
            onClose: () => undefined,
            onError: () => undefined,
        });

        connection.fallbackRequestHandler = (request) =>
            Promise.resolve({ success: true, value: Math.round(Number(request.params?.value)) });

        try {
            await connection.send("app.register", { applicationId: "org.gtkx.test", pid: process.pid });
            expect(await textResult(session.client, "gtkx_slide", { widgetId: "scale", value: 40 })).toBe("Slid to 40");
            const rounded = await textResult(session.client, "gtkx_slide", { widgetId: "scale", value: 40.4 });
            expect(rounded).not.toBe("Slid to 40.4");
            expect(rounded).toContain("is now 40:");
        } finally {
            await connection.close();
        }
    });

    it("keeps the connection of a stdio client whose answer exceeds the size it accepts", async () => {
        using project = mkdtempDisposableSync(join(tmpdir(), "gtkx-mcp-test-"));
        const socketPath = join(project.path, "app.sock");
        const client = new Client({ name: "integration", version: "1.0.0" });

        await client.connect(
            new StdioClientTransport({
                command: process.execPath,
                args: ["--import", loader, serverFixture],
                cwd: project.path,
                env: { ...process.env, GTKX_MCP_SOCKET_PATH: socketPath },
            }),
        );

        try {
            await expect.poll(() => existsSync(socketPath)).toBe(true);
            const socket = createConnection(socketPath);
            await once(socket, "connect");

            const connection = ProtocolConnection.fromSocket(socket, {
                onClose: () => undefined,
                onError: () => undefined,
            });

            connection.fallbackRequestHandler = (request) =>
                Promise.resolve(
                    request.method === "widget.screenshot"
                        ? { data: "A".repeat(11 * 1024 * 1024), mimeType: "image/png" }
                        : { tree: "Application > Button" },
                );

            await connection.send("app.register", {
                applicationId: "org.gtkx.test",
                pid: process.pid,
                projectRoot: project.path,
            });

            const target = { applicationId: "org.gtkx.test" };

            expect(await client.callTool({ name: "gtkx_take_screenshot", arguments: target })).toMatchObject({
                isError: true,
            });

            expect(await textResult(client, "gtkx_get_widget_tree", target)).toBe("Application > Button");
        } finally {
            await client.close();
        }
    });

    it("lists the project's app when it reconnects during the first call of a new session", async () => {
        await using session = await openServer();
        const socket = createConnection(session.socketPath);
        await once(socket, "connect");

        const connection = ProtocolConnection.fromSocket(socket, {
            onClose: () => undefined,
            onError: () => undefined,
        });

        connection.fallbackRequestHandler = () => Promise.resolve({ windows: [] });

        try {
            const [apps] = await Promise.all([
                textResult(session.client, "gtkx_list_apps"),
                delay(200).then(() =>
                    connection.send("app.register", {
                        applicationId: "org.gtkx.project",
                        projectRoot: session.root,
                        pid: process.pid,
                    }),
                ),
            ]);

            expect(JSON.parse(apps)).toEqual([expect.objectContaining({ applicationId: "org.gtkx.project" })]);
        } finally {
            await connection.close();
        }
    });

    it("lists a Storybook explorer that reconnects after the project's app during the first call", async () => {
        await using session = await openServer();

        const connect = async () => {
            const socket = createConnection(session.socketPath);
            await once(socket, "connect");

            const connection = ProtocolConnection.fromSocket(socket, {
                onClose: () => undefined,
                onError: () => undefined,
            });

            connection.fallbackRequestHandler = () => Promise.resolve({ windows: [] });

            return connection;
        };

        const register = (connection: ProtocolConnection, applicationId: string) =>
            connection.send("app.register", { applicationId, projectRoot: session.root, pid: process.pid });

        const app = await connect();
        let explorer: ProtocolConnection | undefined;

        try {
            const [apps] = await Promise.all([
                textResult(session.client, "gtkx_list_apps"),
                delay(100).then(() => register(app, "org.gtkx.project")),
                delay(1500).then(async () => {
                    explorer = await connect();
                    await register(explorer, "org.gtkx.project.Storybook");
                }),
            ]);

            expect(JSON.parse(apps)).toEqual([
                expect.objectContaining({ applicationId: "org.gtkx.project" }),
                expect.objectContaining({ applicationId: "org.gtkx.project.Storybook" }),
            ]);
        } finally {
            await Promise.all([app.close(), explorer?.close()]);
        }
    });

    it("rejects arguments a tool does not declare instead of ignoring them", async () => {
        await using session = await openServer();
        const socket = createConnection(session.socketPath);
        await once(socket, "connect");

        const connection = ProtocolConnection.fromSocket(socket, {
            onClose: () => undefined,
            onError: () => undefined,
        });

        connection.fallbackRequestHandler = () => Promise.resolve({ widgets: [] });

        try {
            await connection.send("app.register", { applicationId: "org.gtkx.test", pid: process.pid });
            await textResult(session.client, "gtkx_query_widgets", { by: "role", value: "button" });

            for (const args of [
                { by: "role", value: "button", name: "Increment" },
                { by: "role", value: "button", options: { label: "Increment" } },
            ]) {
                expect(await session.client.callTool({ name: "gtkx_query_widgets", arguments: args })).toMatchObject({
                    isError: true,
                });
            }

            expect(await session.client.callTool({ name: "gtkx_list_apps", arguments: { wait: true } })).toMatchObject({
                isError: true,
            });
        } finally {
            await connection.close();
        }
    });

    it("waits for a query's answer as long as its timeout asks, and then as long as for any other request", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        await using session = await openServer();
        const socket = createConnection(session.socketPath);
        await once(socket, "connect");

        const connection = ProtocolConnection.fromSocket(socket, {
            onClose: () => undefined,
            onError: () => undefined,
        });

        const queries: PromiseWithResolvers<{ widgets: [] }>[] = [];
        const received = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];

        connection.fallbackRequestHandler = () => {
            const query = Promise.withResolvers<{ widgets: [] }>();
            received[queries.length]?.resolve();
            queries.push(query);

            return query.promise;
        };

        const query = (timeout: number) =>
            session.client.callTool(
                {
                    name: "gtkx_query_widgets",
                    arguments: { applicationId: "org.gtkx.test", by: "text", value: "Imported", options: { timeout } },
                },
                undefined,
                { timeout: 600_000 },
            );

        try {
            await connection.send("app.register", { applicationId: "org.gtkx.test", pid: process.pid });
            const answered = query(40_000);
            await received[0]?.promise;
            await vi.advanceTimersByTimeAsync(69_000);
            queries[0]?.resolve({ widgets: [] });
            expect(await answered).not.toMatchObject({ isError: true });
            const unanswered = query(40_000);
            await received[1]?.promise;
            await vi.advanceTimersByTimeAsync(70_000);
            expect(await unanswered).toMatchObject({ isError: true });
        } finally {
            vi.useRealTimers();
            await connection.close();
        }
    });

    it("routes requests without an application ID only to an app from the server's project, waiting for it while it reconnects", async () => {
        await using session = await openServer();
        writeFileSync(join(session.root, "gtkx.config.mjs"), "export default {};");
        const other = mkdtempDisposableSync(join(tmpdir(), "gtkx-mcp-other-"));

        const apps = [
            { applicationId: "org.gtkx.other", projectRoot: other.path },
            { applicationId: "org.gtkx.project.Storybook", projectRoot: session.root },
            { applicationId: "org.gtkx.project", projectRoot: session.root },
        ];

        const connections = await Promise.all(
            apps.map(async (app) => {
                const socket = createConnection(session.socketPath);
                await once(socket, "connect");

                const connection = ProtocolConnection.fromSocket(socket, {
                    onClose: () => undefined,
                    onError: () => undefined,
                });

                connection.fallbackRequestHandler = () => Promise.resolve({ tree: app.applicationId });

                return connection;
            }),
        );

        const registerProjectApp = async () => {
            await delay(200);
            await connections[2]?.send("app.register", { ...apps[2], pid: process.pid });
        };

        try {
            await connections[0]?.send("app.register", { ...apps[0], pid: process.pid });
            await connections[1]?.send("app.register", { ...apps[1], pid: process.pid });

            const [atStartup] = await Promise.all([
                textResult(session.client, "gtkx_get_widget_tree"),
                registerProjectApp(),
            ]);

            expect(atStartup).toBe("org.gtkx.project");

            expect(await textResult(session.client, "gtkx_get_widget_tree", { applicationId: "org.gtkx.other" })).toBe(
                "org.gtkx.other",
            );

            await connections[2]?.send("app.unregister");

            const [afterRestart] = await Promise.all([
                textResult(session.client, "gtkx_get_widget_tree"),
                registerProjectApp(),
            ]);

            expect(afterRestart).toBe("org.gtkx.project");
            await connections[2]?.send("app.unregister");

            expect(await textResult(session.client, "gtkx_get_widget_tree", { appTimeout: 0 })).toBe(
                "org.gtkx.project.Storybook",
            );

            await connections[1]?.send("app.unregister");

            expect(
                await session.client.callTool({ name: "gtkx_get_widget_tree", arguments: { appTimeout: 0 } }),
            ).toMatchObject({ isError: true });

            expect(await textResult(session.client, "gtkx_get_widget_tree", { applicationId: "org.gtkx.other" })).toBe(
                "org.gtkx.other",
            );
        } finally {
            await Promise.all(connections.map((connection) => connection.close()));
            other[Symbol.dispose]();
        }
    });

    it("keeps every running copy of an app listed and reachable, and prefers the copy from the server's project", async () => {
        await using session = await openServer();
        writeFileSync(join(session.root, "gtkx.config.mjs"), "export default {};");
        using other = mkdtempDisposableSync(join(tmpdir(), "gtkx-mcp-other-"));

        const copies = [
            { applicationId: "org.gtkx.project", projectRoot: session.root, pid: 101 },
            { applicationId: "org.gtkx.project", projectRoot: other.path, pid: 102 },
            { applicationId: "org.gtkx.project", projectRoot: other.path, pid: 103 },
        ];

        const connections: ProtocolConnection[] = [];

        const listedPids = async () =>
            (JSON.parse(await textResult(session.client, "gtkx_list_apps")) as { pid: number; windows: unknown }[]).map(
                ({ pid, windows }) => ({ pid, windows }),
            );

        const tree = (args: Record<string, unknown> = {}) => textResult(session.client, "gtkx_get_widget_tree", args);

        try {
            for (const copy of copies) {
                const socket = createConnection(session.socketPath);
                await once(socket, "connect");

                const connection = ProtocolConnection.fromSocket(socket, {
                    onClose: () => undefined,
                    onError: () => undefined,
                });

                connection.fallbackRequestHandler = () =>
                    Promise.resolve({ tree: String(copy.pid), windows: [{ id: String(copy.pid), title: null }] });

                connections.push(connection);
                await connection.send("app.register", copy);
            }

            expect(await listedPids()).toEqual(
                copies.map(({ pid }) => ({ pid, windows: [{ id: String(pid), title: null }] })),
            );

            expect(await tree()).toBe("101");
            expect(await tree({ applicationId: "org.gtkx.project" })).toBe("101");
            expect(await tree({ pid: 102 })).toBe("102");
            expect(await tree({ applicationId: "org.gtkx.project", pid: 103 })).toBe("103");
            await connections[0]?.send("app.unregister");
            expect((await listedPids()).map(({ pid }) => pid)).toEqual([102, 103]);
            expect(await tree({ applicationId: "org.gtkx.project" })).toBe("103");

            expect(
                await session.client.callTool({
                    name: "gtkx_get_widget_tree",
                    arguments: { pid: 101, appTimeout: 0 },
                }),
            ).toMatchObject({ isError: true });
        } finally {
            await Promise.all(connections.map((connection) => connection.close()));
        }
    });

    it("enforces tool selection and reports requests without an application", async () => {
        await using session = await openServer({
            settings: { tools: ["gtkx_*", "!gtkx_take_screenshot"], isReadOnly: true },
        });

        const names = (await session.client.listTools()).tools.map((tool) => tool.name);
        expect(names).toContain("gtkx_get_widget_tree");
        expect(names).not.toContain("gtkx_click");
        expect(names).not.toContain("gtkx_take_screenshot");

        expect(
            await session.client.callTool({ name: "gtkx_get_widget_tree", arguments: { appTimeout: 0 } }),
        ).toMatchObject({ isError: true });
    });

    it("registers and lists an app while it loads an API reference, and stops without waiting for the reference", async () => {
        await using session = await openServer();
        writeFileSync(join(session.root, "gtkx.config.mjs"), blockingConfig);
        let isAnswered = false;

        const docs = textResult(session.client, "gtkx_get_api_docs", { symbol: "Gio.File" }).then(
            () => {
                isAnswered = true;
            },
            () => undefined,
        );

        await delay(1000);
        const socket = createConnection(session.socketPath);
        await once(socket, "connect");

        const connection = ProtocolConnection.fromSocket(socket, {
            onClose: () => undefined,
            onError: () => undefined,
        });

        connection.fallbackRequestHandler = () => Promise.resolve({ windows: [] });

        try {
            await connection.send("app.register", { applicationId: "org.gtkx.test", pid: process.pid });

            expect(JSON.parse(await textResult(session.client, "gtkx_list_apps"))).toEqual([
                expect.objectContaining({ applicationId: "org.gtkx.test" }),
            ]);

            await session.server.stop();
            await docs;
            expect(isAnswered).toBe(false);
        } finally {
            await connection.close();
        }
    });

    it("exits when its client disconnects while it loads an API reference", async () => {
        using project = mkdtempDisposableSync(join(tmpdir(), "gtkx-mcp-test-"));
        using library = mkdtempDisposableSync(join(tmpdir(), "gtkx-mcp-library-"));
        writeFileSync(join(library.path, "gtkx.config.mjs"), blockingConfig);

        const server = spawn(process.execPath, ["--import", loader, serverFixture], {
            cwd: project.path,
            env: { ...process.env, GTKX_MCP_SOCKET_PATH: join(project.path, "app.sock") },
            stdio: ["pipe", "pipe", "inherit"],
        });

        onTestFinished(() => {
            server.kill("SIGKILL");
        });

        const exited = once(server, "exit");

        const messages: JSONRPCMessage[] = [
            {
                jsonrpc: "2.0",
                id: "initialize",
                method: "initialize",
                params: {
                    protocolVersion: LATEST_PROTOCOL_VERSION,
                    capabilities: {},
                    clientInfo: { name: "integration", version: "1.0.0" },
                },
            },
            { jsonrpc: "2.0", method: "notifications/initialized" },
            {
                jsonrpc: "2.0",
                id: "docs",
                method: "tools/call",
                params: {
                    name: "gtkx_get_api_docs",
                    arguments: { symbol: "Gio.File", projectRoot: library.path },
                },
            },
        ];

        let output = "";

        server.stdout.on("data", (chunk: Buffer) => {
            output += chunk.toString();
        });

        server.stdin.write(messages.map(serializeMessage).join(""));
        await expect.poll(() => output, { timeout: REFERENCE_TIMEOUT_MS }).toContain("\n");
        await delay(1000);
        server.stdin.end();
        expect(await exited).toEqual([0, null]);
        expect(output.trim().split("\n")).toEqual([expect.stringContaining('"id":"initialize"')]);
    });

    it("serves upstream API reference tools and resources from a component library's configuration", async () => {
        await using session = await openServer();
        writeFileSync(join(session.root, "gtkx.config.mjs"), 'export default { libraries: ["Gio-2.0"] };');
        const docs = await textResult(session.client, "gtkx_get_api_docs", { symbol: "Gio.File", kind: "interface" });
        expect(docs).toContain("Gio");
        expect(docs).toContain("File");

        expect(await textResult(session.client, "gtkx_search_api", { query: "replaceContentsAsync" })).toContain(
            '"name": "File.replaceContentsAsync",\n    "kind": "method"',
        );

        expect(
            await textResult(session.client, "gtkx_get_api_docs", {
                symbol: "Gio.File.replaceContentsAsync",
                kind: "method",
            }),
        ).toContain("# Gio.File.replaceContentsAsync");

        expect((await session.client.listResourceTemplates()).resourceTemplates.length).toBeGreaterThan(0);
    });

    it("finds the names a namespace exports from its overrides", async () => {
        await using session = await openServer();
        writeFileSync(join(session.root, "gtkx.config.mjs"), 'export default { libraries: ["Gio-2.0"] };');

        expect(await textResult(session.client, "gtkx_search_api", { query: "TYPE_STRING" })).toContain(
            '"namespace": "GObject",\n    "name": "TYPE_STRING"',
        );

        for (const symbol of [
            "GObject.TYPE_STRING",
            "GObject.signalConnect",
            "GLib.VariantValue",
            "Gio.ActionEntryObj",
        ]) {
            expect(await textResult(session.client, "gtkx_get_api_docs", { symbol })).toContain(`# ${symbol}\n`);
        }
    });

    it("documents the members the bindings declare beyond the GIR entries", async () => {
        await using session = await openServer();
        writeFileSync(join(session.root, "gtkx.config.mjs"), "export default {};");
        const docs = (symbol: string) => textResult(session.client, "gtkx_get_api_docs", { symbol });
        const search = (query: string, kind: string) => textResult(session.client, "gtkx_search_api", { query, kind });
        const connect = await docs("GObject.Object.connect");
        expect(connect).toContain("handler: TypedSignalHandler<TThis, K>, isAfter?: boolean): SignalHandlerId\n");
        expect(connect).toContain("without the emitting instance first");
        expect(await docs("GObject.Object.emit")).toContain("sigName: K, ...args: SignalEmitArguments<TThis, K>):");
        expect(await docs("Gtk.Button.connect")).toContain("`Gtk.Button` inherits it from `GObject.Object`.");

        expect(await docs("GObject.ParamSpecInt.minimum")).toContain(
            "`number` · read-only\n\nminimum value for the property specified",
        );

        expect(await docs("GLib.Error.name")).toContain("get name(): string\n");
        expect(await docs("Gtk.Widget.vfuncSnapshot")).toContain("vfuncSnapshot(snapshot: Gtk.Snapshot): void\n");
        expect(await docs("Gtk.Button.constructor")).toContain("constructor(props?: Gtk.ButtonConstructorProps)\n");
        expect(await docs("GObject.ParamSpec.__type__")).toContain("__type__: GObject.Type\n");
        expect(await docs("Gtk.Orientation.HORIZONTAL")).toContain("### `HORIZONTAL`\n\n`0`\n");

        expect(await docs("Gio.DBusError.getRemoteError")).toContain(
            "getRemoteError(error: GLib.Error): string | null\n",
        );

        expect(await search("Widget.vfuncSnap", "vfunc")).toContain(
            '"name": "Widget.vfuncSnapshot",\n    "kind": "vfunc"',
        );

        expect(await search("Orientation.HORIZ", "value")).toContain(
            '"name": "Orientation.HORIZONTAL",\n    "kind": "value"',
        );
    });

    it("documents the members overrides declare on generated classes with their published signatures", async () => {
        await using session = await openServer();
        writeFileSync(join(session.root, "gtkx.config.mjs"), 'export default { libraries: ["GtkSource-5"] };');
        const docs = (symbol: string) => textResult(session.client, "gtkx_get_api_docs", { symbol });

        expect(await textResult(session.client, "gtkx_search_api", { query: "deepUnpack" })).toContain(
            '"name": "Variant.deepUnpack",\n    "kind": "method"',
        );

        const deepUnpack = await docs("GLib.Variant.deepUnpack");
        expect(deepUnpack).toContain("deepUnpack<Type extends string = S>(): VariantValue<Type>\n");
        expect(deepUnpack).toContain("Unpacks containers recursively");
        expect(await docs("GLib.Variant.parse")).toContain("parse(type: VariantType | null, text: string): Variant\n");

        expect(await docs("Gtk.RecentManager.addFull")).toContain(
            "addFull(uri: string, recentData: RecentData | RecentDataObj): boolean\n",
        );

        expect(await docs("Gio.Application.runAsync")).toContain(
            "runAsync(argv: readonly string[] | null): Promise<number>\n",
        );

        expect(await docs("GApplication")).toContain("runAsync(argv: readonly string[] | null): Promise<number>\n");

        expect(await docs("Gio.File.loadContentsAsync")).toContain(
            "): Promise<[Uint8Array<ArrayBuffer>, string | null]>\n",
        );

        expect(await docs("GtkSource.Buffer.on")).toContain("`GtkSource.Buffer` inherits it from `GObject.Object`.");

        expect(
            await session.client.callTool({ name: "gtkx_get_api_docs", arguments: { symbol: "GLib.Variant.getData" } }),
        ).toMatchObject({ isError: true });
    });

    it("starts beside another server or an unrelated file at its socket path, and takes the socket over once it is free", async () => {
        await using owner = await openServer();
        await using contender = await openServer({ socketPath: owner.socketPath });
        writeFileSync(join(contender.root, "gtkx.config.mjs"), 'export default { libraries: ["Gio-2.0"] };');

        expect(await textResult(contender.client, "gtkx_search_api", { query: "replaceContentsAsync" })).toContain(
            "File.replaceContentsAsync",
        );

        expect(await contender.client.callTool({ name: "gtkx_list_apps", arguments: {} })).toMatchObject({
            isError: true,
        });

        expect(JSON.parse(await textResult(owner.client, "gtkx_list_apps"))).toEqual([]);
        const path = join(owner.root, "keep.txt");
        writeFileSync(path, "keep");
        await using invalid = await openServer({ socketPath: path });

        expect(await invalid.client.callTool({ name: "gtkx_list_apps", arguments: {} })).toMatchObject({
            isError: true,
        });

        expect(existsSync(path)).toBe(true);
        await owner.server.stop();
        let connection: ProtocolConnection | undefined;

        const registerApp = async () => {
            await expect.poll(() => existsSync(owner.socketPath), { timeout: 10_000 }).toBe(true);
            const socket = createConnection(owner.socketPath);
            await once(socket, "connect");

            connection = ProtocolConnection.fromSocket(socket, {
                onClose: () => undefined,
                onError: () => undefined,
            });

            connection.fallbackRequestHandler = () => Promise.resolve({ tree: "Application > Button" });

            await connection.send("app.register", {
                applicationId: "org.gtkx.test",
                projectRoot: contender.root,
                pid: process.pid,
            });
        };

        try {
            const [tree] = await Promise.all([textResult(contender.client, "gtkx_get_widget_tree"), registerApp()]);
            expect(tree).toBe("Application > Button");
        } finally {
            await connection?.close();
        }
    });
});
