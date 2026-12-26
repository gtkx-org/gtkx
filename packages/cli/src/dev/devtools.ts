import { once } from "@gtkx/utils";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import type { DevToolsHook } from "./devtools-inspector.js";

type DevToolsBackend = {
    initialize: () => void;
    connectToDevTools: (options: {
        websocket: WebSocket;
        retryConnectionDelay: number;
        isReloadAndProfileSupported: boolean;
    }) => void;
};

const DEFAULT_PORT = 8097;
const RECONNECT_DELAY_MS = 2000;

let socket: WebSocket | null = null;
let reconnectTimer: NodeJS.Timeout | undefined;

// The backend finds where an element was created through an Error.prepareStackTrace of its own, which gets positions in
// the transformed module. Without it the backend parses error.stack, where Node names positions in the source.
const BackendError = new Proxy(Error, { set: () => true });

// The backend bundle reads browser globals that Node lacks (https://github.com/react/react/issues/33103).
// Binding them as parameters instead of globals keeps the application from seeing a `window` and taking
// browser code paths.
const loadBackend = (): DevToolsBackend => {
    const filename = fileURLToPath(import.meta.resolve("react-devtools-core"));
    const backendModule = { exports: {} };
    const globals = {
        self: globalThis,
        window: globalThis,
        requestAnimationFrame: setImmediate,
        cancelAnimationFrame: clearImmediate,
        Error: BackendError,
    };
    const evaluate = compileFunction(readFileSync(filename, "utf8"), ["module", "exports", ...Object.keys(globals)], {
        filename,
    });
    evaluate.call(undefined, backendModule, backendModule.exports, ...Object.values(globals));

    return backendModule.exports as DevToolsBackend;
};

const connect = (backend: DevToolsBackend, url: string): void => {
    const current = new WebSocket(url);
    socket = current;
    current.addEventListener("close", () => {
        if (socket === current) {
            reconnectTimer = setTimeout(() => {
                connect(backend, url);
            }, RECONNECT_DELAY_MS);
        }
    });
    // connectToDevTools retries on the socket it was given, which cannot reopen. A zero delay ends that retry at once
    // instead of keeping the process alive for its default two seconds; connect() opens a new socket instead.
    backend.connectToDevTools({ websocket: current, retryConnectionDelay: 0, isReloadAndProfileSupported: false });
};

/** Loads GTK, so it must not run before the application sets its text domain, as in `McpClient`. */
const inspectWidgets = async (hook: DevToolsHook): Promise<void> => {
    const { inspectWithDevTools } = await import("./devtools-inspector.js");
    inspectWithDevTools(hook);
};

const connectDevTools = (): void => {
    const backend = loadBackend();
    backend.initialize();
    const hook = Reflect.get(globalThis, "__REACT_DEVTOOLS_GLOBAL_HOOK__") as DevToolsHook;
    hook.on(
        "renderer",
        once(() => void inspectWidgets(hook)),
    );
    connect(backend, `ws://localhost:${Number(process.env.REACT_DEVTOOLS_PORT) || DEFAULT_PORT}`);
};

const disconnectDevTools = (): void => {
    clearTimeout(reconnectTimer);
    const current = socket;
    socket = null;
    current?.close();
};

export { connectDevTools, disconnectDevTools };
