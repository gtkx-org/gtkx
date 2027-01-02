import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const loader = new URL("../../../../scripts/register-workspace-loader.ts", import.meta.url).href;
const UNUSABLE_RELEASED_MEMORY = { GLIBC_TUNABLES: "glibc.malloc.tcache_count=0:glibc.malloc.perturb=128" };

const runFixture = async (
    name: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    signal: AbortSignal,
): Promise<string> => {
    const { stdout } = await promisify(execFile)(
        process.execPath,
        [...process.execArgv, "--import", loader, join(import.meta.dirname, "../fixtures", name), ...args],
        { env: { ...process.env, ...env }, signal, killSignal: "SIGKILL" },
    );

    return stdout;
};

const openDisplay = (): Gdk.Display => {
    const display = Gdk.Display.open(null);

    if (display === null) {
        throw new Error("Display tests require a display");
    }

    return display;
};

const createContext = (display: Gdk.Display): Gdk.GLContext => {
    const context = display.createGlContext();
    context.realize();

    return context;
};

afterEach(() => {
    Gdk.GLContext.clearCurrent();
});

describe("a display that closes", () => {
    it.each(["close", "runDispose"] as const)("clears its current OpenGL context in %s()", (method) => {
        const display = openDisplay();
        createContext(display).makeCurrent();
        display[method]();
        expect(Gdk.GLContext.getCurrent()).toBeNull();
    });

    it("clears an OpenGL context that a closed handler makes current", () => {
        const display = openDisplay();
        const context = createContext(display);

        display.on("closed", () => {
            context.makeCurrent();
        });

        display.close();
        expect(Gdk.GLContext.getCurrent()).toBeNull();
    });

    it("leaves the OpenGL context of another display current", () => {
        const other = openDisplay();
        const context = createContext(other);
        context.makeCurrent();
        openDisplay().close();
        expect(Gdk.GLContext.getCurrent()).toBe(context);
        other.close();
    });

    it.for([
        { renderer: "cairo", method: "close", content: "window" },
        { renderer: "cairo", method: "close", content: "popover" },
        { renderer: "gl", method: "close", content: "window" },
        { renderer: "gl", method: "close", content: "popover" },
        { renderer: "cairo", method: "runDispose", content: "popover" },
        { renderer: "gl", method: "runDispose", content: "popover" },
    ])(
        "destroys an open $content in $method() with the $renderer renderer",
        async ({ renderer, method, content }, { signal }) => {
            const env = { GSK_RENDERER: renderer };
            expect(await runFixture("closed-display-window.ts", [method, content], env, signal)).toBe("destroyed");
        },
    );

    it.for([
        { renderer: "cairo", method: "close" },
        { renderer: "gl", method: "close" },
        { renderer: "cairo", method: "runDispose" },
        { renderer: "gl", method: "runDispose" },
    ])(
        "lets another display use OpenGL after $method() when its dmabuf formats were read, with the $renderer renderer",
        async ({ renderer, method }, { signal }) => {
            const env = { GSK_RENDERER: renderer };
            expect(await runFixture("closed-display-dmabuf-formats.ts", [method], env, signal)).toBe("current");
        },
    );

    it.concurrent.for([
        { renderer: "gl", method: "close" },
        { renderer: "vulkan", method: "close" },
        { renderer: "gl", method: "runDispose" },
        { renderer: "vulkan", method: "runDispose" },
    ])(
        "lets the app go on after $method() when a window drew on it with the $renderer renderer",
        async ({ renderer, method }, { signal }) => {
            const env = { GDK_DISABLE: "", GSK_RENDERER: renderer, GSK_CACHE_TIMEOUT: "1" };
            expect(await runFixture("closed-display-cache.ts", [method], env, signal)).toBe("running");
        },
    );

    it("lets a surface be disposed after it", async ({ signal }) => {
        expect(await runFixture("closed-display-surface.ts", [], UNUSABLE_RELEASED_MEMORY, signal)).toBe("disposed");
    });

    it("lives as long as a window that was shown on it", async () => {
        const windows: Gtk.Window[] = [];

        const witness = (() => {
            const display = openDisplay();
            const window = new Gtk.Window({ display });
            windows.push(window);
            window.destroy();
            display.close();

            return finalizationWitness(display);
        })();

        await gcUntil(() => !isNativeHandleAlive(witness), 10);
        expect(isNativeHandleAlive(witness)).toBe(true);
        windows.length = 0;
        await gcUntil(() => !isNativeHandleAlive(witness));
        expect(isNativeHandleAlive(witness)).toBe(false);
    });
});

it("lets a device leave the default seat after a window on another display is gone", async ({ signal }) => {
    expect(await runFixture("removed-device.ts", [], UNUSABLE_RELEASED_MEMORY, signal)).toBe("removed");
});
