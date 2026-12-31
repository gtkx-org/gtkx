import { keepAlive, onExit } from "@gtkx/runtime";
import { createRequire } from "node:module";
import {
    type ExternalObject,
    getHandle,
    type Handle,
    registerWrapperClass,
    resolveType,
    t,
    wrapHandle,
} from "@gtkx/runtime/internal";
import { onExit as onSignalExit } from "signal-exit";

type OnSignalExit = (callback: () => void) => void;

const onSignalExit3 = createRequire(import.meta.url)("signal-exit-3") as OnSignalExit;
const HOLD_TIMEOUT_MS = 60_000;
const HANDLED_MODE = "handled";
const HANDLED_EXIT_CODE = 7;
const NATIVE_EXIT_MODE = "native-exit";
const SIGNAL_EXIT_MODE = "signal-exit";
const BLOCKED_MODE = "blocked";
const FAILING_MODE = "failing";

class Application {}

const holdProcess = (): void => {
    setTimeout(() => {
        process.stdout.write("HELD TOO LONG\n");
    }, HOLD_TIMEOUT_MS);
};

const takeOverSignal = (): void => {
    process.on("SIGTERM", () => {
        process.exit(HANDLED_EXIT_CODE);
    });
};

const listenWithSignalExit = (): void => {
    onSignalExit(() => {
        process.stdout.write("SIGNAL-EXIT 4 RAN\n");
    });
    onSignalExit3(() => {
        process.stdout.write("SIGNAL-EXIT 3 RAN\n");
    });
};

const announceExit = (): void => {
    process.stdout.write("ONEXIT RAN\n");
};

const failToExit = (): void => {
    process.on("uncaughtException", () => {
        process.stdout.write("REPORTED\n");
    });
    onExit(() => {
        throw new Error("the exit callback failed");
    });
};

const exitInsideNativeCall = (): void => {
    registerWrapperClass(Application, resolveType("libgio-2.0.so.0", "g_application_get_type"));
    const create = t.bind("libgio-2.0.so.0", "g_application_new", [t.string(), t.int32], t.object("full"));
    const run = t.bind(
        "libgio-2.0.so.0",
        "g_application_run",
        [t.object(), t.int32, t.array(t.string(), "array", "borrowed", { isZeroTerminated: true })],
        t.int32,
    );
    const application = wrapHandle(create("org.gtkx.ExitSignalFixture", 0) as ExternalObject<Handle>);

    run(getHandle(application), 2, ["exit-signal", "--help"]);
};

const blockEventLoop = (): void => {
    process.stdout.write("READY\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
};

const start = (mode: string): void => {
    if (mode === BLOCKED_MODE) {
        blockEventLoop();
        return;
    }

    if (mode === NATIVE_EXIT_MODE) {
        exitInsideNativeCall();
        return;
    }

    onExit(announceExit);

    if (mode === FAILING_MODE) {
        failToExit();
    }

    if (mode.includes(SIGNAL_EXIT_MODE)) {
        listenWithSignalExit();
        keepAlive(true);
    } else {
        holdProcess();
    }

    if (mode.includes(HANDLED_MODE)) {
        takeOverSignal();
    }

    process.stdout.write("READY\n");
};

start(process.argv[2] ?? "");
