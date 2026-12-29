import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { describe, expect, it } from "vitest";
import { errorFrom, inGlContext } from "./helpers/gl-context.js";

const APIS = [
    ["desktop OpenGL", Gdk.GLAPI.GL],
    ["OpenGL ES", Gdk.GLAPI.GLES],
] as const;

describe.each(APIS)("getParameter on %s", (_, allowedApis) => {
    it("reads a limit as a number", async () => {
        const size = await inGlContext(() => gl.getParameter(gl.MAX_TEXTURE_SIZE), allowedApis);
        expect(size).toBeGreaterThanOrEqual(2048);
    });

    it("reads an enable as a boolean", async () => {
        const values = await inGlContext(() => {
            gl.enable(gl.DEPTH_TEST);
            const enabled = gl.getParameter(gl.DEPTH_TEST);
            gl.disable(gl.DEPTH_TEST);

            return [enabled, gl.getParameter(gl.DEPTH_TEST)];
        }, allowedApis);

        expect(values).toEqual([true, false]);
    });

    it("reads vectors as typed arrays and the color mask as booleans", async () => {
        const values = await inGlContext(() => {
            const viewport = gl.getParameter(gl.VIEWPORT);
            gl.viewport(1, 2, 3, 4);
            gl.clearColor(0.25, 0.5, 0.75, 1);
            gl.colorMask(true, false, true, false);

            const result = {
                viewport: gl.getParameter(gl.VIEWPORT),
                clearColor: gl.getParameter(gl.COLOR_CLEAR_VALUE),
                colorMask: gl.getParameter(gl.COLOR_WRITEMASK),
            };

            gl.colorMask(true, true, true, true);
            gl.viewport(viewport[0] ?? 0, viewport[1] ?? 0, viewport[2] ?? 0, viewport[3] ?? 0);

            return result;
        }, allowedApis);

        expect(values).toEqual({
            viewport: new Int32Array([1, 2, 3, 4]),
            clearColor: new Float32Array([0.25, 0.5, 0.75, 1]),
            colorMask: [true, false, true, false],
        });
    });

    it("reads 64-bit names as bigints and unsigned masks exactly", async () => {
        const values = await inGlContext(() => {
            gl.stencilMask(0xff_ff_ff_ff);

            return {
                elementIndex: gl.getParameter(gl.MAX_ELEMENT_INDEX),
                blockSize: gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE),
                stencilMask: gl.getParameter(gl.STENCIL_WRITEMASK),
            };
        }, allowedApis);

        expect(values.elementIndex).toBeGreaterThan(0n);
        expect(values.blockSize).toBeGreaterThanOrEqual(16_384n);
        expect(values.stencilMask).toBe(0xff_ff_ff_ff);
    });

    it("reads a list whose length is a limit", async () => {
        const values = await inGlContext(
            () => ({
                count: gl.getParameter(gl.NUM_COMPRESSED_TEXTURE_FORMATS),
                formats: gl.getParameter(gl.COMPRESSED_TEXTURE_FORMATS),
            }),
            allowedApis,
        );

        expect(values.formats).toBeInstanceOf(Uint32Array);
        expect(values.formats.length).toBe(values.count);
        expect(values.formats.every((format) => format !== 0)).toBe(true);
    });

    it("reads strings and restores a framebuffer binding after an offscreen pass", async () => {
        const values = await inGlContext(() => {
            const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
            const framebuffer = gl.genFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            const offscreen = gl.getParameter(gl.FRAMEBUFFER_BINDING);
            gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
            gl.deleteFramebuffer(framebuffer);

            return {
                version: gl.getParameter(gl.VERSION),
                expectedVersion: gl.getString(gl.VERSION),
                previous,
                offscreen,
                framebuffer,
                restored: gl.getParameter(gl.FRAMEBUFFER_BINDING),
            };
        }, allowedApis);

        expect(values.version).toBe(values.expectedVersion);
        expect(values.offscreen).toBe(values.framebuffer);
        expect(values.restored).toBe(values.previous);
    });

    it("throws for a name it does not read, without calling OpenGL", async () => {
        const result = await inGlContext(
            () => ({
                errors: [
                    errorFrom(() => gl.getParameter(gl.TEXTURE_2D)),
                    errorFrom(() => gl.getIndexedParameter(gl.MAX_TEXTURE_SIZE, 0)),
                ],
                error: gl.getError(),
            }),
            allowedApis,
        );

        expect(result.errors).toEqual([expect.any(RangeError), expect.any(RangeError)]);
        expect(result.error).toBe(gl.NO_ERROR);
    });
});

describe("getParameter on OpenGL ES, for the names that OpenGL lacks", () => {
    it("reads the limits of a point's size", async () => {
        const result = await inGlContext(
            () => ({ range: gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE), error: gl.getError() }),
            Gdk.GLAPI.GLES,
        );

        expect(result.range).toHaveLength(2);
        expect(result.range[1]).toBeGreaterThanOrEqual(1);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("reads the bits of the framebuffer and the mipmap hint", async () => {
        const result = await inGlContext(() => {
            const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
            const framebuffer = gl.genFramebuffer();
            const color = gl.genRenderbuffer();
            const depthStencil = gl.genRenderbuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
            gl.bindRenderbuffer(gl.RENDERBUFFER, color);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 4, 4);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
            gl.bindRenderbuffer(gl.RENDERBUFFER, depthStencil);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, 4, 4);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depthStencil);
            gl.hint(gl.GENERATE_MIPMAP_HINT, gl.NICEST);

            const values = {
                color: [gl.RED_BITS, gl.GREEN_BITS, gl.BLUE_BITS, gl.ALPHA_BITS].map((name) => gl.getParameter(name)),
                depth: gl.getParameter(gl.DEPTH_BITS),
                stencil: gl.getParameter(gl.STENCIL_BITS),
                hint: gl.getParameter(gl.GENERATE_MIPMAP_HINT),
                error: gl.getError(),
            };

            gl.hint(gl.GENERATE_MIPMAP_HINT, gl.DONT_CARE);
            gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
            gl.deleteFramebuffer(framebuffer);
            gl.deleteRenderbuffer(color);
            gl.deleteRenderbuffer(depthStencil);

            return values;
        }, Gdk.GLAPI.GLES);

        expect(result).toEqual({
            color: [8, 8, 8, 8],
            depth: 24,
            stencil: 8,
            hint: gl.NICEST,
            error: gl.NO_ERROR,
        });
    });
});

describe.each(APIS)("getIndexedParameter on %s", (_, allowedApis) => {
    it("reads a buffer range bound to an indexed target", async () => {
        const values = await inGlContext(() => {
            const buffer = gl.genBuffer();
            gl.bindBuffer(gl.UNIFORM_BUFFER, buffer);
            gl.bufferData(gl.UNIFORM_BUFFER, 64, null, gl.STATIC_DRAW);
            gl.bindBufferRange(gl.UNIFORM_BUFFER, 1, buffer, 0, 32);

            const result = {
                buffer,
                binding: gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, 1),
                start: gl.getIndexedParameter(gl.UNIFORM_BUFFER_START, 1),
                size: gl.getIndexedParameter(gl.UNIFORM_BUFFER_SIZE, 1),
            };

            gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, 0);
            gl.deleteBuffer(buffer);

            return result;
        }, allowedApis);

        expect(values).toEqual({ buffer: values.buffer, binding: values.buffer, start: 0, size: 32 });
    });

    it("records INVALID_VALUE for an index past the target's range", async () => {
        const result = await inGlContext(() => {
            const count = gl.getParameter(gl.MAX_UNIFORM_BUFFER_BINDINGS);

            return { binding: gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, count), error: gl.getError() };
        }, allowedApis);

        expect(result).toEqual({ binding: 0, error: gl.INVALID_VALUE });
    });
});

it("records INVALID_ENUM for a name the context lacks", async () => {
    const result = await inGlContext(
        () => ({ mode: gl.getParameter(gl.POLYGON_MODE), error: gl.getError() }),
        Gdk.GLAPI.GLES,
    );

    expect(result).toEqual({ mode: 0, error: gl.INVALID_ENUM });
});

it("throws without a current GdkGLContext", () => {
    Gdk.GLContext.clearCurrent();
    expect(() => gl.getParameter(gl.MAX_TEXTURE_SIZE)).toThrow(RangeError);
    expect(() => gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, 0)).toThrow(RangeError);
});
