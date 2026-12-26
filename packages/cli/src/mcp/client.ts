import * as Gio from "@gtkx/gi/gio";
import type * as Gtk from "@gtkx/gi/gtk";
import {
    isConnectionClosedError,
    type JSONRPCRequest,
    ProtocolConnection,
    RECONNECT_DELAY_MS,
    resolveMcpSocketPath,
    type Result,
} from "@gtkx/mcp/internal";
import { error, errorMessage, info, normalizeError } from "@gtkx/utils";
import * as net from "node:net";
import type { TestingModuleLoader } from "./testing-loader.js";
import { WidgetRegistry } from "./widget-registry.js";

type McpClientOptions = {
    socketPath?: string;
    applicationId: string;
    lastApplicationError: () => string | null;
    loadTesting: TestingModuleLoader;
    reportUncaughtError: (cause: unknown) => void;
    isHeadless: boolean;
};

type ConnectCallbacks = {
    onSuccess?: (() => void) | undefined;
    onError?: ((error: Error) => void) | undefined;
};

type ConnectSettler = {
    succeed: () => void;
    fail: (error: Error) => void;
};

const REGISTER_TIMEOUT_MS = 30_000;
const DISCONNECT_ERROR_CODES: Set<string> = new Set(["ENOENT", "ECONNREFUSED", "EPIPE", "ECONNRESET"]);

const connectSettler = (callbacks: ConnectCallbacks): ConnectSettler => {
    let isSettled = false;

    const settle = (notify: () => void): void => {
        if (isSettled) {
            return;
        }

        isSettled = true;
        notify();
    };

    return {
        succeed: () => {
            settle(() => callbacks.onSuccess?.());
        },
        fail: (failure) => {
            settle(() => callbacks.onError?.(failure));
        },
    };
};

class McpClient {
    private socket: net.Socket | null = null;
    private connection: ProtocolConnection | null = null;
    private socketPath: string;
    private applicationId: string;
    private reconnectTimer: NodeJS.Timeout | null = null;
    private hasConnected = false;
    private isStopping = false;
    private pendingConnectReject: ((error: Error) => void) | null = null;
    private registry = new WidgetRegistry();
    private lastApplicationError: () => string | null;
    private loadTesting: TestingModuleLoader;
    private reportUncaughtError: (cause: unknown) => void;
    private isHeadless: boolean;

    constructor(options: McpClientOptions) {
        this.socketPath = resolveMcpSocketPath(options.socketPath);
        this.applicationId = options.applicationId;
        this.lastApplicationError = options.lastApplicationError;
        this.loadTesting = options.loadTesting;
        this.reportUncaughtError = options.reportUncaughtError;
        this.isHeadless = options.isHeadless;
    }

    private handleClose(): void {
        if (this.hasConnected) {
            info("Disconnected from MCP server");
            this.hasConnected = false;
        }

        this.socket = null;
        this.connection = null;
        this.scheduleReconnect();
    }

    private handleSocketError(socketError: Error): void {
        const code = (socketError as NodeJS.ErrnoException).code;

        if (isConnectionClosedError(socketError) || (code !== undefined && DISCONNECT_ERROR_CODES.has(code))) {
            this.scheduleReconnect();
        } else {
            error("Socket error:", socketError.message);
        }
    }

    private async registerWithServer(settle: ConnectSettler): Promise<void> {
        try {
            await this.register();
            info("Registered with MCP server");
            settle.succeed();
        } catch (registerError) {
            if (!isConnectionClosedError(registerError)) {
                error("Failed to register with MCP server:", errorMessage(registerError));
            }
            settle.fail(normalizeError(registerError));
        }
    }

    private attemptConnect(callbacks: ConnectCallbacks = {}): void {
        const settle = connectSettler(callbacks);

        const socket = net.createConnection(this.socketPath, () => {
            info(`Connected to MCP server at ${this.socketPath}`);
            this.hasConnected = true;
            void this.registerWithServer(settle);
        });

        const connection = ProtocolConnection.fromSocket(socket, {
            onClose: () => {
                this.handleClose();
            },
            onError: (socketError) => {
                this.handleSocketError(socketError);
                settle.fail(socketError);
            },
        });

        connection.fallbackRequestHandler = (request) => this.handleRequest(request);
        this.socket = socket;
        this.connection = connection;
    }

    private scheduleReconnect(): void {
        if (this.reconnectTimer || this.isStopping) {
            return;
        }

        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.attemptConnect();
        }, RECONNECT_DELAY_MS);
    }

    private register(): Promise<unknown> {
        if (!this.connection) {
            return Promise.reject(new Error("Connection not initialized"));
        }

        return this.connection.send(
            "app.register",
            {
                applicationId: this.applicationId,
                pid: process.pid,
                projectRoot: process.cwd(),
            },
            REGISTER_TIMEOUT_MS,
        );
    }

    /**
     * Loads GTK here and not with this module. GLib decides once, at its first message, whether the process translates,
     * and GTK can cause that message as it loads, which must not come before the application sets its text domain.
     */
    private async handleRequest(request: JSONRPCRequest): Promise<Result> {
        const [{ Application, Window }, { dispatch }] = await Promise.all([
            import("@gtkx/gi/gtk"),
            import("./handlers.js"),
        ]);

        if (!(Gio.Application.getDefault() instanceof Application)) {
            throw new TypeError(this.notRunningMessage());
        }

        this.registry.refresh(Window.listToplevels() as Gtk.Window[]);

        return dispatch(request.method, request.params, {
            registry: this.registry,
            loadTesting: this.loadTesting,
            reportUncaughtError: this.reportUncaughtError,
            isHeadless: this.isHeadless,
        });
    }

    private notRunningMessage(): string {
        const applicationError = this.lastApplicationError();

        if (applicationError === null) {
            return "Application not initialized";
        }

        return (
            "The application is not running. The last error gtkx dev reported for it was: " +
            `${applicationError}\nFix the error and save the file; gtkx dev then restarts the application.`
        );
    }

    async connect(): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            this.pendingConnectReject = reject;

            this.attemptConnect({
                onSuccess: () => {
                    this.pendingConnectReject = null;
                    resolve();
                },
                onError: (connectError) => {
                    this.pendingConnectReject = null;
                    reject(connectError);
                },
            });
        });
    }

    disconnect(): void {
        this.isStopping = true;

        if (this.pendingConnectReject) {
            this.pendingConnectReject(new Error("Client disconnected before connection registered"));
            this.pendingConnectReject = null;
        }

        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        if (this.socket) {
            void Promise.allSettled([this.connection?.send("app.unregister")]);
            this.socket.destroy();
            this.socket = null;
        }

        this.connection = null;
        this.hasConnected = false;
    }
}

export { McpClient };
