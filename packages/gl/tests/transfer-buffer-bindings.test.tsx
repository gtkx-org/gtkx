import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { describe, expect, it } from "vitest";
import { errorFrom, inGlContext } from "./helpers/gl-context.js";

const APIS = [
    ["desktop OpenGL", Gdk.GLAPI.GL],
    ["OpenGL ES", Gdk.GLAPI.GLES],
] as const;

const withBuffer = (target: number, size: number): number => {
    const buffer = gl.genBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, size, null, gl.STATIC_DRAW);

    return buffer;
};

const unbind = (target: number, buffer: number): void => {
    gl.bindBuffer(target, 0);
    gl.deleteBuffer(buffer);
};

const readTexel = (texture: number): number[] => {
    const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const framebuffer = gl.genFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const texel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, texel);
    gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
    gl.deleteFramebuffer(framebuffer);

    return [...texel];
};

describe.each(APIS)("typed arrays and bound transfer buffers on %s", (_, allowedApis) => {
    it("reads pixels into a typed array only while no buffer is bound to PIXEL_PACK_BUFFER", async () => {
        const result = await inGlContext(() => {
            gl.clearColor(1, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            const pixel = new Uint8Array(4);
            const packBuffer = withBuffer(gl.PIXEL_PACK_BUFFER, 64);
            const bound = [
                errorFrom(() => {
                    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                }),
                errorFrom(() => {
                    gl.readnPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel.byteLength, pixel);
                }),
                errorFrom(() => {
                    gl.readPixels(0, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                }),
            ];
            const boundError = gl.getError();
            unbind(gl.PIXEL_PACK_BUFFER, packBuffer);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);

            return { bound, boundError, pixel: [...pixel], error: gl.getError() };
        }, allowedApis);

        expect(result.bound).toEqual([expect.any(RangeError), expect.any(RangeError), expect.any(RangeError)]);
        expect(result.boundError).toBe(gl.NO_ERROR);
        expect(result.pixel).toEqual([255, 0, 0, 255]);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("uploads from a typed array only while no buffer is bound to PIXEL_UNPACK_BUFFER", async () => {
        const result = await inGlContext(() => {
            const texture = gl.genTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            const texel = new Uint8Array([0, 255, 0, 255]);
            const unpackBuffer = withBuffer(gl.PIXEL_UNPACK_BUFFER, 64);
            const bound = [
                errorFrom(() => {
                    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, texel);
                }),
                errorFrom(() => {
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, texel);
                }),
                errorFrom(() => {
                    gl.compressedTexSubImage2D(
                        gl.TEXTURE_2D,
                        0,
                        0,
                        0,
                        4,
                        4,
                        gl.COMPRESSED_RGBA8_ETC2_EAC,
                        16,
                        new Uint8Array(16),
                    );
                }),
            ];
            const boundError = gl.getError();
            unbind(gl.PIXEL_UNPACK_BUFFER, unpackBuffer);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, texel);
            const uploaded = readTexel(texture);
            gl.deleteTexture(texture);

            return { bound, boundError, uploaded, error: gl.getError() };
        }, allowedApis);

        expect(result.bound).toEqual([expect.any(RangeError), expect.any(RangeError), expect.any(RangeError)]);
        expect(result.boundError).toBe(gl.NO_ERROR);
        expect(result.uploaded).toEqual([0, 255, 0, 255]);
        expect(result.error).toBe(gl.NO_ERROR);
    });
});

it("reads query results only while no buffer is bound to QUERY_BUFFER", async () => {
    const result = await inGlContext(() => {
        const query = gl.genQuery();
        gl.beginQuery(gl.SAMPLES_PASSED, query);
        gl.endQuery(gl.SAMPLES_PASSED);
        const queryBuffer = withBuffer(gl.QUERY_BUFFER, 16);
        const bound = [
            errorFrom(() => gl.getQueryObjectiv(query, gl.QUERY_RESULT)),
            errorFrom(() => gl.getQueryObjectuiv(query, gl.QUERY_RESULT)),
            errorFrom(() => gl.getQueryObjecti64v(query, gl.QUERY_RESULT)),
            errorFrom(() => gl.getQueryObjectui64v(query, gl.QUERY_RESULT)),
        ];
        const boundError = gl.getError();
        unbind(gl.QUERY_BUFFER, queryBuffer);
        const samples = gl.getQueryObjectuiv(query, gl.QUERY_RESULT);
        gl.deleteQuery(query);

        return { bound, boundError, samples, error: gl.getError() };
    });

    expect(result.bound).toEqual([
        expect.any(RangeError),
        expect.any(RangeError),
        expect.any(RangeError),
        expect.any(RangeError),
    ]);
    expect(result.boundError).toBe(gl.NO_ERROR);
    expect(result.samples).toBe(0);
    expect(result.error).toBe(gl.NO_ERROR);
});
