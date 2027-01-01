import * as Gdk from "@gtkx/gi/gdk";
import { afterEach, describe, expect, it } from "vitest";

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
});
