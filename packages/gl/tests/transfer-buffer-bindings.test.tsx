import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { describe, expect, it } from "vitest";
import { compile, errorFrom, inGlContext, link } from "./helpers/gl-context.js";

const APIS = [
    ["desktop OpenGL", Gdk.GLAPI.GL],
    ["OpenGL ES", Gdk.GLAPI.GLES],
] as const;

const SAMPLE_VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }`;

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];
const BLUE = [0, 0, 255, 255];

const withBuffer = (target: number, size: number): number => {
    const buffer = gl.genBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, size, null, gl.STATIC_DRAW);

    return buffer;
};

const withData = (target: number, data: Uint8Array): number => {
    const buffer = gl.genBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data.byteLength, data, gl.STATIC_DRAW);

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

const sampleTexel = (sampler: "sampler2D" | "sampler2DArray", texture: number, layer = 0): number[] => {
    const target = sampler === "sampler2D" ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY;
    const texel = sampler === "sampler2D" ? "ivec2(0)" : `ivec3(0, 0, ${String(layer)})`;

    const program = link(
        compile(gl.VERTEX_SHADER, SAMPLE_VERTEX),
        compile(
            gl.FRAGMENT_SHADER,
            `#version 300 es
precision highp float;
precision highp ${sampler};
uniform ${sampler} uTexture;
out vec4 color;
void main() { color = texelFetch(uTexture, ${texel}, 0); }`,
        ),
    );

    const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const framebuffer = gl.genFramebuffer();
    const renderbuffer = gl.genRenderbuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, renderbuffer);
    gl.viewport(0, 0, 1, 1);
    const vertexArray = gl.genVertexArray();
    gl.bindVertexArray(vertexArray);
    gl.useProgram(program);
    gl.bindTexture(target, texture);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    gl.useProgram(0);
    gl.bindVertexArray(0);
    gl.deleteVertexArray(vertexArray);
    gl.deleteProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
    gl.deleteRenderbuffer(renderbuffer);
    gl.deleteFramebuffer(framebuffer);

    return [...pixel];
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

describe.each(APIS)("byte offsets into bound pixel buffers on %s", (_, allowedApis) => {
    it("reads frames into one pack buffer at successive offsets", async () => {
        const frameBytes = 2 * 2 * 4;

        const result = await inGlContext(() => {
            const staging = withBuffer(gl.PIXEL_PACK_BUFFER, 3 * frameBytes);
            gl.clearColor(1, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.readPixels(0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, 0);
            gl.clearColor(0, 1, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.readPixels(0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, frameBytes);
            gl.clearColor(0, 0, 1, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.readnPixels(0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, frameBytes, 2 * frameBytes);
            const frames = new Uint8Array(3 * frameBytes);
            gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, frames.byteLength, frames);
            unbind(gl.PIXEL_PACK_BUFFER, staging);

            return { frames: [...frames], error: gl.getError() };
        }, allowedApis);

        expect(result.frames).toEqual([RED, RED, RED, RED, GREEN, GREEN, GREEN, GREEN, BLUE, BLUE, BLUE, BLUE].flat());
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("uploads textures from offsets into one unpack buffer and samples them", async () => {
        const result = await inGlContext(() => {
            const source = withData(gl.PIXEL_UNPACK_BUFFER, new Uint8Array([RED, GREEN, BLUE].flat()));
            const texture = gl.genTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, 4);
            const allocated = sampleTexel("sampler2D", texture);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 8);
            const updated = sampleTexel("sampler2D", texture);
            const layers = gl.genTexture();
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, layers);
            gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, 4);
            gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
            const layered = [sampleTexel("sampler2DArray", layers, 0), sampleTexel("sampler2DArray", layers, 1)];
            unbind(gl.PIXEL_UNPACK_BUFFER, source);
            gl.deleteTexture(texture);
            gl.deleteTexture(layers);

            return { allocated, updated, layered, error: gl.getError() };
        }, allowedApis);

        expect(result.allocated).toEqual(GREEN);
        expect(result.updated).toEqual(BLUE);
        expect(result.layered).toEqual([GREEN, RED]);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("uploads a compressed image from an offset as from the same bytes in client memory", async () => {
        const blocks = new Uint8Array(32).fill(0x5a, 16);

        const result = await inGlContext(() => {
            const upload = (data: ArrayBufferView | number): number[] => {
                const texture = gl.genTexture();
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.compressedTexImage2D(gl.TEXTURE_2D, 0, gl.COMPRESSED_RGBA8_ETC2_EAC, 4, 4, 0, 16, data);
                const texel = sampleTexel("sampler2D", texture);
                gl.deleteTexture(texture);

                return texel;
            };

            const fromClient = [upload(blocks.subarray(0, 16)), upload(blocks.subarray(16))];
            const source = withData(gl.PIXEL_UNPACK_BUFFER, blocks);
            const fromBuffer = upload(16);
            unbind(gl.PIXEL_UNPACK_BUFFER, source);

            return { fromClient, fromBuffer, error: gl.getError() };
        }, allowedApis);

        expect(result.fromClient[0]).not.toEqual(result.fromClient[1]);
        expect(result.fromBuffer).toEqual(result.fromClient[1]);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("refuses offsets that are invalid, have no buffer to address or run past its end", async () => {
        const result = await inGlContext(() => {
            const texture = gl.genTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            const etc = gl.COMPRESSED_RGBA8_ETC2_EAC;

            const unbound = [
                errorFrom(() => {
                    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
                }),
                errorFrom(() => {
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, 0);
                }),
                errorFrom(() => {
                    gl.compressedTexImage2D(gl.TEXTURE_2D, 0, etc, 4, 4, 0, 16, 0);
                }),
            ];

            const pack = withBuffer(gl.PIXEL_PACK_BUFFER, 16);
            const unpack = withBuffer(gl.PIXEL_UNPACK_BUFFER, 16);

            const invalid = [-4, 0.5, 2 ** 53, Number.NaN].map((offset) =>
                errorFrom(() => {
                    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, offset);
                }),
            );

            const fits = [
                errorFrom(() => {
                    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 12);
                }),
                errorFrom(() => {
                    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 12);
                }),
            ];

            const past = [
                errorFrom(() => {
                    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 13);
                }),
                errorFrom(() => {
                    gl.readPixels(0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, 4);
                }),
                errorFrom(() => {
                    gl.readnPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 4, 16);
                }),
                errorFrom(() => {
                    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 13);
                }),
                errorFrom(() => {
                    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, 12);
                }),
                errorFrom(() => {
                    gl.compressedTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, 4, etc, 16, 4);
                }),
            ];

            const views = [
                errorFrom(() => {
                    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
                }),
                errorFrom(() => {
                    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
                }),
            ];

            unbind(gl.PIXEL_PACK_BUFFER, pack);
            unbind(gl.PIXEL_UNPACK_BUFFER, unpack);
            gl.deleteTexture(texture);

            return { unbound, invalid, fits, past, views, error: gl.getError() };
        }, allowedApis);

        for (const thrown of [...result.unbound, ...result.invalid, ...result.past, ...result.views]) {
            expect(thrown).toBeInstanceOf(RangeError);
        }

        expect(result.fits).toEqual([undefined, undefined]);
        expect(result.error).toBe(gl.NO_ERROR);
    });
});

it("reads a texture image into a pack buffer at an offset", async () => {
    const result = await inGlContext(() => {
        const texture = gl.genTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(GREEN));
        const staging = withData(gl.PIXEL_PACK_BUFFER, new Uint8Array(8));
        gl.getTextureImage(texture, 0, gl.RGBA, gl.UNSIGNED_BYTE, 4, 4);

        const past = errorFrom(() => {
            gl.getTextureImage(texture, 0, gl.RGBA, gl.UNSIGNED_BYTE, 4, 5);
        });

        const bytes = new Uint8Array(8);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes.byteLength, bytes);
        unbind(gl.PIXEL_PACK_BUFFER, staging);
        gl.deleteTexture(texture);

        return { bytes: [...bytes], past, error: gl.getError() };
    });

    expect(result.bytes).toEqual([0, 0, 0, 0, ...GREEN]);
    expect(result.past).toBeInstanceOf(RangeError);
    expect(result.error).toBe(gl.NO_ERROR);
});

it("refuses a compressed upload at an offset while the compressed block store is not 0", async () => {
    const result = await inGlContext(() => {
        const texture = gl.genTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        const source = withBuffer(gl.PIXEL_UNPACK_BUFFER, 32);
        gl.pixelStorei(gl.UNPACK_COMPRESSED_BLOCK_SIZE, 16);

        const thrown = errorFrom(() => {
            gl.compressedTexImage2D(gl.TEXTURE_2D, 0, gl.COMPRESSED_RGBA8_ETC2_EAC, 4, 4, 0, 16, 16);
        });

        gl.pixelStorei(gl.UNPACK_COMPRESSED_BLOCK_SIZE, 0);
        unbind(gl.PIXEL_UNPACK_BUFFER, source);
        gl.deleteTexture(texture);

        return { thrown, error: gl.getError() };
    });

    expect(result.thrown).toBeInstanceOf(RangeError);
    expect(result.error).toBe(gl.NO_ERROR);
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
