import { quit as unmountRoots } from "@gtkx/react";
import { quit } from "@gtkx/runtime";
import { setRelaunchHandler } from "@gtkx/runtime/internal";
import { act, getIsReactActEnvironment, setIsReactActEnvironment } from "./act.js";
import { runCleanupCallbacks } from "./cleanup-registry.js";
import { registerMatchers } from "./matchers.js";
import { widgetSnapshotSerializer } from "./pretty-widget.js";
import { cleanup } from "./render.js";
import { delay } from "./timers.js";

type RunnerHook = "beforeAll" | "afterEach" | "afterAll";
type SnapshotExpect = { addSnapshotSerializer: (serializer: typeof widgetSnapshotSerializer) => void };

const callRunnerHook = (name: RunnerHook, callback: () => unknown): void => {
    const hook: unknown = Reflect.get(globalThis, name);

    if (typeof hook === "function") {
        (hook as (callback: () => unknown) => void)(callback);
    }
};

const registerActEnvironment = (): void => {
    let wasReactActEnvironment: boolean | undefined;

    callRunnerHook("beforeAll", () => {
        wasReactActEnvironment = getIsReactActEnvironment();
        setIsReactActEnvironment(true);
    });

    callRunnerHook("afterAll", () => {
        setIsReactActEnvironment(wasReactActEnvironment);
    });
};

const registerRelaunchHandler = (): void => {
    callRunnerHook("beforeAll", () => {
        setRelaunchHandler(() => undefined);
    });
};

const registerSnapshotSerializer = (): void => {
    const expect: unknown = Reflect.get(globalThis, "expect");

    if (expect && typeof (expect as SnapshotExpect).addSnapshotSerializer === "function") {
        (expect as SnapshotExpect).addSnapshotSerializer(widgetSnapshotSerializer);
    }
};

const unmountLeftRoots = async (): Promise<void> => {
    await act(() => {
        unmountRoots();
    });
};

const tearDown = (): Promise<void> => runCleanupCallbacks([unmountLeftRoots, () => delay(0), quit]);

const registerTestRuntimeHooks = (): void => {
    registerActEnvironment();
    registerRelaunchHandler();
    callRunnerHook("afterEach", cleanup);
    callRunnerHook("afterAll", tearDown);
    registerMatchers();
    registerSnapshotSerializer();
};

registerTestRuntimeHooks();
