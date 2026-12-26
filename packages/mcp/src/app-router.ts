import { type JSONRPCRequest, McpError, type Result } from "@modelcontextprotocol/sdk/types.js";
import type { AppConnections, ConnectionEvent, ProtocolConnection, RequestParams } from "./transport.js";
import {
    appNotFoundError,
    CONNECTION_CLOSED_CODE,
    connectionWriteFailedError,
    invalidRequestError,
    methodNotFoundError,
    noAppConnectedError,
    type ProtocolError,
    protocolErrorFrom,
    REQUEST_TIMEOUT_CODE,
    requestTimeoutError,
} from "./protocol/errors.js";
import { type AppInfo, type AppTarget, RECONNECT_DELAY_MS, RegisterParamsSchema } from "./protocol/schemas.js";

type AppRegisteredEvent = CustomEvent<AppInfo>;
type AppUnregisteredEvent = CustomEvent<AppInfo>;
type PendingAppWait = { reject: (error: Error) => void };
type ProjectMatcher = (projectRoot: string) => boolean;
type AppMatcher = (info: AppInfo) => boolean;

type AppRouterOptions = {
    /** Returns the root of the project the server started in, or `undefined` when it started outside one. */
    serverProjectRoot: () => string | undefined;
    /** Whether a directory an app reports belongs to the server's project. */
    isServerProject: ProjectMatcher;
    /** Opens the app socket, resolving at once when it is already open. */
    openSocket: () => Promise<void>;
};

type RegisteredApp = {
    info: AppInfo;
    connection: ProtocolConnection;
};

/** How long an app may take to answer a request, beyond the wait the request asks of it. */
const REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_APP_TIMEOUT_MS = 10_000;
const STORYBOOK_APPLICATION_ID_SUFFIX = ".Storybook";

const routerStoppedError = (): Error => new Error("GTKX MCP server stopped while waiting for an application");

const appWaitTimeoutError = (timeout: number): Error =>
    new Error(
        `Timeout waiting for app registration after ${String(timeout)}ms. ` +
            "Make sure your GTKX app is running with 'gtkx dev'.",
    );

const projectAppNotRunningError = (projectRoot: string): Error =>
    new Error(
        `The app this server serves, from the project at ${projectRoot}, is not running: start it with ` +
            "'gtkx dev' in that directory. Without applicationId or pid the tools use only this project's app; pass " +
            "one from gtkx_list_apps to target another running app.",
    );

function appRegisteredEvent(info: AppInfo): AppRegisteredEvent {
    return new CustomEvent("appRegistered", { detail: info });
}

function appUnregisteredEvent(info: AppInfo): AppUnregisteredEvent {
    return new CustomEvent("appUnregistered", { detail: info });
}

const isDefaultTarget = (target: AppTarget): boolean => target.applicationId === undefined && target.pid === undefined;

const matchesTarget = (info: AppInfo, { applicationId, pid }: AppTarget): boolean =>
    (applicationId === undefined || info.applicationId === applicationId) && (pid === undefined || info.pid === pid);

class AppRouter extends EventTarget {
    private apps: Map<string, RegisteredApp> = new Map();

    private unregisteredConnections: Set<string> = new Set();

    private connections: AppConnections;

    private pendingAppWaits: Set<PendingAppWait> = new Set();

    private isDisposed = false;

    private options: AppRouterOptions;

    private listeningSince: number | undefined;

    private projectAppLeftAt: number | undefined;

    constructor(connections: AppConnections, options: AppRouterOptions) {
        super();
        this.connections = connections;
        this.options = options;
        this.connections.onRequest = (connection, request) => this.handleRequest(connection, request);

        this.connections.addEventListener("connection", (event) => {
            this.unregisteredConnections.add((event as ConnectionEvent).detail.id);
        });

        this.connections.addEventListener("disconnection", (event) => {
            const connection = (event as ConnectionEvent).detail;
            this.unregisteredConnections.delete(connection.id);
            this.removeApp(connection);
        });
    }

    private findTargetApp(target: AppTarget): RegisteredApp | undefined {
        const apps = [...this.apps.values()].filter(({ info }) => matchesTarget(info, target));

        return apps.findLast(({ info }) => this.isFromServerProject(info)) ?? apps.at(-1);
    }

    private resolveTargetApp(target: AppTarget): RegisteredApp {
        const app = isDefaultTarget(target) ? this.getDefaultApp() : this.findTargetApp(target);

        if (app) {
            return app;
        }

        throw isDefaultTarget(target) ? noAppConnectedError() : appNotFoundError(target);
    }

    private handleRequest(connection: ProtocolConnection, request: JSONRPCRequest): Promise<Result> {
        if (this.isDisposed) {
            return Promise.reject(routerStoppedError());
        }

        if (request.method === "app.register") {
            return Promise.resolve(this.handleRegister(connection, request));
        }

        if (request.method === "app.unregister") {
            this.removeApp(connection);

            return Promise.resolve({ success: true });
        }

        return Promise.reject(methodNotFoundError(request.method));
    }

    private handleRegister(connection: ProtocolConnection, request: JSONRPCRequest): Result {
        const parseResult = RegisterParamsSchema.safeParse(request.params);

        if (!parseResult.success) {
            throw invalidRequestError(parseResult.error.message);
        }

        const params = parseResult.data;
        this.removeApp(connection);
        this.unregisteredConnections.delete(connection.id);
        this.apps.set(connection.id, { info: params, connection });
        this.dispatchEvent(appRegisteredEvent(params));

        return { success: true };
    }

    private toAppError(app: RegisteredApp, error: McpError, timeout: number): ProtocolError {
        if (error.code === CONNECTION_CLOSED_CODE) {
            this.removeApp(app.connection);

            return connectionWriteFailedError(app.info.applicationId);
        }

        if (error.code === REQUEST_TIMEOUT_CODE) {
            return requestTimeoutError(timeout);
        }

        return protocolErrorFrom(error);
    }

    private removeApp(connection: ProtocolConnection): void {
        const app = this.apps.get(connection.id);

        if (app === undefined) {
            return;
        }

        this.apps.delete(connection.id);

        if (this.isProjectApp(app.info)) {
            this.projectAppLeftAt = Date.now();
        }

        this.dispatchEvent(appUnregisteredEvent(app.info));
    }

    private isFromServerProject(info: AppInfo): boolean {
        return info.projectRoot !== undefined && this.options.isServerProject(info.projectRoot);
    }

    private isDefaultCandidate(info: AppInfo): boolean {
        return this.options.serverProjectRoot() === undefined || this.isFromServerProject(info);
    }

    private defaultAppTimeoutError(timeout: number): Error {
        const projectRoot = this.options.serverProjectRoot();

        return projectRoot === undefined ? appWaitTimeoutError(timeout) : projectAppNotRunningError(projectRoot);
    }

    private isProjectApp(info: AppInfo): boolean {
        return this.isFromServerProject(info) && !info.applicationId.endsWith(STORYBOOK_APPLICATION_ID_SUFFIX);
    }

    private startupReconnectWait(): number {
        const now = Date.now();

        if (this.listeningSince === undefined || now - this.listeningSince >= RECONNECT_DELAY_MS) {
            return 0;
        }

        return this.listeningSince + 2 * RECONNECT_DELAY_MS - now;
    }

    private hasSettledStartup(): boolean {
        return (
            this.unregisteredConnections.size === 0 && this.apps.values().some(({ info }) => this.isProjectApp(info))
        );
    }

    private projectAppWait(timeout: number): number {
        const now = Date.now();
        const waits = [this.startupReconnectWait()];

        if (this.projectAppLeftAt !== undefined && now - this.projectAppLeftAt < timeout) {
            waits.push(timeout);
        }

        return Math.min(timeout, Math.max(...waits));
    }

    private async waitForDefaultApp(timeout: number): Promise<AppInfo> {
        const startedAt = Date.now();
        const projectApp = this.apps.values().find(({ info }) => this.isProjectApp(info));

        if (projectApp !== undefined) {
            return projectApp.info;
        }

        const projectWait = this.projectAppWait(timeout);

        if (projectWait > 0) {
            const info = await this.waitForRegistration((candidate) => this.isProjectApp(candidate), projectWait);

            if (info !== undefined) {
                return info;
            }
        }

        const app = this.getDefaultApp();

        if (app !== undefined) {
            return app.info;
        }

        const remaining = Math.max(0, timeout - (Date.now() - startedAt));
        const info = await this.waitForRegistration((candidate) => this.isDefaultCandidate(candidate), remaining);

        if (info === undefined) {
            throw this.defaultAppTimeoutError(timeout);
        }

        return info;
    }

    private async requireRegistration(matches: AppMatcher, timeout: number): Promise<AppInfo> {
        const info = await this.waitForRegistration(matches, timeout);

        if (info === undefined) {
            throw appWaitTimeoutError(timeout);
        }

        return info;
    }

    private async waitForRegistration(matches: AppMatcher, timeout: number): Promise<AppInfo | undefined> {
        const controller = new AbortController();
        const { promise, reject, resolve } = Promise.withResolvers<AppInfo | undefined>();
        const rejectWait = (error: Error): void => {
            controller.abort();
            reject(error);
        };
        const pendingWait: PendingAppWait = { reject: rejectWait };
        const timeoutId = setTimeout(() => {
            resolve(undefined);
        }, timeout);

        this.addEventListener(
            "appRegistered",
            (event) => {
                const info = (event as AppRegisteredEvent).detail;

                if (matches(info)) {
                    resolve(info);
                }
            },
            { signal: controller.signal },
        );
        this.pendingAppWaits.add(pendingWait);

        try {
            return await promise;
        } finally {
            clearTimeout(timeoutId);
            controller.abort();
            this.pendingAppWaits.delete(pendingWait);
        }
    }

    getApps(): AppInfo[] {
        return this.apps
            .values()
            .map((app) => app.info)
            .toArray();
    }

    /**
     * The app a request without a target goes to: for a server started inside a project, the project's app or else
     * its Storybook explorer, the last connected of several copies, and never another project's app; for a server
     * started outside a project, the first connected app.
     */
    getDefaultApp(): RegisteredApp | undefined {
        const apps = [...this.apps.values()];

        if (this.options.serverProjectRoot() === undefined) {
            return apps[0];
        }

        const fromServerProject = apps.filter(({ info }) => this.isFromServerProject(info));

        return fromServerProject.findLast(({ info }) => this.isProjectApp(info)) ?? fromServerProject.at(-1);
    }

    getProjectRoot(): string | undefined {
        return this.getDefaultApp()?.info.projectRoot;
    }

    /**
     * Opens the app socket unless it is open, and records when it started accepting connections, which starts the
     * apps' reconnect window. Rejects while another GTKX MCP server owns the socket; a later call claims it once
     * that server has stopped.
     */
    async listen(): Promise<void> {
        if (this.isDisposed) {
            throw routerStoppedError();
        }

        await this.options.openSocket();
        this.listeningSince ??= Date.now();
    }

    dispose(): void {
        if (this.isDisposed) {
            return;
        }

        this.isDisposed = true;
        const error = routerStoppedError();

        for (const pendingWait of this.pendingAppWaits) {
            pendingWait.reject(error);
        }
    }

    /**
     * Opens the app socket like `listen`, then resolves once the apps that were running when the socket started
     * listening have had their first client reconnect interval to register. In that interval it waits for the
     * interval to end, then, until two reconnect intervals after the socket started, for every connection accepted
     * by then to register and for the project's app; after the interval it resolves at once.
     */
    async waitForStartupReconnect(): Promise<void> {
        await this.listen();
        const wait = this.startupReconnectWait();

        if (this.isDisposed || wait === 0) {
            return;
        }

        const deadline = Date.now() + wait;
        await this.waitForRegistration(() => false, wait - RECONNECT_DELAY_MS);

        if (!this.hasSettledStartup()) {
            await this.waitForRegistration(() => this.hasSettledStartup(), Math.max(0, deadline - Date.now()));
        }
    }

    /**
     * Opens the app socket like `listen` and resolves with the first app registered, waiting up to `timeout` when
     * none is.
     */
    async waitForAnyApp(timeout: number = DEFAULT_APP_TIMEOUT_MS): Promise<AppInfo> {
        await this.listen();
        const app = this.apps.values().next();

        return app.done === true ? this.requireRegistration(() => true, timeout) : app.value.info;
    }

    /**
     * Opens the app socket like `listen` and resolves with the app a request is routed to, waiting up to `timeout`
     * for it to register. When several apps match the target, it is the one from the server's project, or else the
     * one that connected last. Without a target this is the app `getDefaultApp` picks, and a server started inside a
     * project rejects when none from its project registers in time. While the project's app is expected back the wait
     * holds out for it instead of settling for its Storybook explorer: for `timeout` after it disconnects, and, for a
     * request in the first client reconnect interval after the socket starts listening, until two reconnect intervals
     * after it started.
     */
    async waitForApp(target: AppTarget, timeout: number = DEFAULT_APP_TIMEOUT_MS): Promise<AppInfo> {
        await this.listen();

        if (isDefaultTarget(target)) {
            return this.waitForDefaultApp(timeout);
        }

        const app = this.findTargetApp(target);

        if (app) {
            return app.info;
        }

        return this.requireRegistration((info) => matchesTarget(info, target), timeout);
    }

    /**
     * Sends a request to the app `waitForApp` resolves, and rejects when the app has not answered within
     * `REQUEST_TIMEOUT_MS` more than `requestedWait`, the milliseconds the request asks the app to wait, such as a
     * query's timeout.
     */
    async sendToApp<T>(
        target: AppTarget,
        method: string,
        params?: RequestParams,
        waitTimeout?: number,
        requestedWait = 0,
    ): Promise<T> {
        await this.waitForApp(target, waitTimeout);
        const app = this.resolveTargetApp(target);
        const timeout = REQUEST_TIMEOUT_MS + requestedWait;

        try {
            return await app.connection.send<T>(method, params, timeout);
        } catch (error) {
            if (error instanceof McpError) {
                throw this.toAppError(app, error, timeout);
            }

            throw error;
        }
    }
}

export { AppRouter, type AppRegisteredEvent, type AppUnregisteredEvent };
