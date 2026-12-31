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

describe("a Float16Array", () => {
    it("fills a buffer and reads it back", async () => {
        const result = await inGlContext(() => {
            const buffer = gl.genBuffer();
            const values = new Float16Array([0.5, 2, 4, -1]);
            const out = new Float16Array(4);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, values.byteLength, values, gl.STATIC_READ);
            gl.getBufferSubData(gl.ARRAY_BUFFER, 0, out.byteLength, out);
            gl.deleteBuffer(buffer);

            return { values: [...out], error: gl.getError() };
        });

        expect(result).toEqual({ values: [0.5, 2, 4, -1], error: gl.NO_ERROR });
    });

    it("uploads and reads back half-float pixels", async () => {
        const result = await inGlContext(() => {
            const texture = gl.genTexture();
            const framebuffer = gl.genFramebuffer();
            const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
            const pixels = new Float16Array(4);
            gl.bindTexture(gl.TEXTURE_2D, texture);

            gl.texImage2D(
                gl.TEXTURE_2D,
                0,
                gl.RGBA16F,
                1,
                1,
                0,
                gl.RGBA,
                gl.HALF_FLOAT,
                new Float16Array([0.5, 2, 4, 1]),
            );

            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.HALF_FLOAT, pixels);
            gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
            gl.deleteFramebuffer(framebuffer);
            gl.deleteTexture(texture);

            return { pixels: [...pixels], error: gl.getError() };
        });

        expect(result).toEqual({ pixels: [0.5, 2, 4, 1], error: gl.NO_ERROR });
    });
});
