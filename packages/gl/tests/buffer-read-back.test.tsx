import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { describe, expect, it } from "vitest";
import { errorFrom, inGlContext } from "./helpers/gl-context.js";

const APIS = [
    ["desktop OpenGL", Gdk.GLAPI.GL, "4."],
    ["OpenGL ES", Gdk.GLAPI.GLES, "OpenGL ES 3."],
] as const;

const withBuffer = <T,>(work: () => T): T => {
    const buffer = gl.genBuffer();
    gl.bindBuffer(gl.COPY_READ_BUFFER, buffer);
    const values = new Float32Array([1, 2, 3, 4]);
    gl.bufferData(gl.COPY_READ_BUFFER, values.byteLength, values, gl.STATIC_READ);

    try {
        return work();
    } finally {
        gl.deleteBuffer(buffer);
    }
};

describe.each(APIS)("getBufferSubData on %s", (_, allowedApis, version) => {
    it("reads a buffer back", async () => {
        const result = await inGlContext(
            () =>
                withBuffer(() => {
                    const out = new Float32Array(4).fill(-1);
                    gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, out.byteLength, out);

                    return { version: gl.getString(gl.VERSION), values: [...out], error: gl.getError() };
                }),
            allowedApis,
        );

        expect(result.version.startsWith(version)).toBe(true);
        expect(result).toMatchObject({ values: [1, 2, 3, 4], error: gl.NO_ERROR });
    });

    it("writes into a view from its first byte", async () => {
        const result = await inGlContext(
            () =>
                withBuffer(() => {
                    const memory = new Float32Array(6).fill(-1);
                    gl.getBufferSubData(gl.COPY_READ_BUFFER, 4, 8, memory.subarray(2, 4));

                    return { values: [...memory], error: gl.getError() };
                }),
            allowedApis,
        );

        expect(result).toEqual({ values: [-1, -1, 2, 3, -1, -1], error: gl.NO_ERROR });
    });

    it("leaves the view unchanged and records INVALID_VALUE for a range past the buffer's end", async () => {
        const result = await inGlContext(
            () =>
                withBuffer(() => {
                    const out = new Float32Array(4).fill(-1);
                    gl.getBufferSubData(gl.COPY_READ_BUFFER, 4, out.byteLength, out);

                    return { values: [...out], error: gl.getError() };
                }),
            allowedApis,
        );

        expect(result).toEqual({ values: [-1, -1, -1, -1], error: gl.INVALID_VALUE });
    });

    it("reads nothing for a size of zero", async () => {
        const result = await inGlContext(
            () =>
                withBuffer(() => {
                    const out = new Float32Array(4).fill(-1);
                    gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, 0, out);

                    return { values: [...out], error: gl.getError() };
                }),
            allowedApis,
        );

        expect(result).toEqual({ values: [-1, -1, -1, -1], error: gl.NO_ERROR });
    });

    it("refuses a view shorter than the size and a negative offset or size", async () => {
        const errors = await inGlContext(
            () =>
                withBuffer(() => [
                    errorFrom(() => gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, 16, new Uint8Array(8))),
                    errorFrom(() => gl.getBufferSubData(gl.COPY_READ_BUFFER, -4, 4, new Uint8Array(4))),
                    errorFrom(() => gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, -4, new Uint8Array(4))),
                ]),
            allowedApis,
        );

        expect(errors).toEqual([expect.any(RangeError), expect.any(RangeError), expect.any(RangeError)]);
    });
});

it("refuses to read a buffer without a current GdkGLContext", () => {
    expect(() => gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, 4, new Uint8Array(4))).toThrow(RangeError);
});
