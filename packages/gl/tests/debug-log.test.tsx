import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { describe, expect, it } from "vitest";
import { inGlContext } from "./helpers/gl-context.js";

const APIS = [
    ["desktop OpenGL", Gdk.GLAPI.GL],
    ["OpenGL ES", Gdk.GLAPI.GLES],
] as const;

const withDebugOutput = <T,>(work: () => T): T => {
    gl.enable(gl.DEBUG_OUTPUT);
    gl.getDebugMessageLog();

    try {
        return work();
    } finally {
        gl.disable(gl.DEBUG_OUTPUT);
    }
};

describe.each(APIS)("getDebugMessageLog on %s", (_, allowedApis) => {
    it("reads the message of a provoked error and empties the log", async () => {
        const result = await inGlContext(
            () =>
                withDebugOutput(() => {
                    gl.useProgram(0);
                    gl.uniform3f(0, 1, 2, 3);
                    const error = gl.getError();

                    return { error, messages: gl.getDebugMessageLog(), after: gl.getDebugMessageLog() };
                }),
            allowedApis,
        );

        const reported = result.messages.find(
            ({ source, type }) => source === gl.DEBUG_SOURCE_API && type === gl.DEBUG_TYPE_ERROR,
        );

        expect(result.error).toBe(gl.INVALID_OPERATION);
        expect(reported?.message.trim().length).toBeGreaterThan(0);
        expect(result.after).toEqual([]);
    });

    it("returns inserted messages oldest first with their text", async () => {
        const messages = await inGlContext(
            () =>
                withDebugOutput(() => {
                    for (const [id, text] of [
                        [7, "first marker"],
                        [8, "zweite Größe"],
                    ] as const) {
                        gl.debugMessageInsert(
                            gl.DEBUG_SOURCE_APPLICATION,
                            gl.DEBUG_TYPE_MARKER,
                            id,
                            gl.DEBUG_SEVERITY_NOTIFICATION,
                            -1,
                            text,
                        );
                    }

                    return gl.getDebugMessageLog();
                }),
            allowedApis,
        );

        expect(messages).toEqual([
            {
                source: gl.DEBUG_SOURCE_APPLICATION,
                type: gl.DEBUG_TYPE_MARKER,
                id: 7,
                severity: gl.DEBUG_SEVERITY_NOTIFICATION,
                message: "first marker",
            },
            {
                source: gl.DEBUG_SOURCE_APPLICATION,
                type: gl.DEBUG_TYPE_MARKER,
                id: 8,
                severity: gl.DEBUG_SEVERITY_NOTIFICATION,
                message: "zweite Größe",
            },
        ]);
    });

    it("returns no messages from an empty log", async () => {
        const result = await inGlContext(
            () => withDebugOutput(() => ({ messages: gl.getDebugMessageLog(), error: gl.getError() })),
            allowedApis,
        );

        expect(result).toEqual({ messages: [], error: gl.NO_ERROR });
    });
});

it("refuses to read the log without a current GdkGLContext", () => {
    expect(() => gl.getDebugMessageLog()).toThrow(RangeError);
});
