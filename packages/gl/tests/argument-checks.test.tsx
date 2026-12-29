import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { describe, expect, it } from "vitest";
import { compile, errorFrom, inGlContext, link } from "./helpers/gl-context.js";

const COMPRESSED_RGBA8_ETC2_EAC = 0x92_78;
const UNKNOWN_ENUM = 0x12_34;

const shortAndExact = (call: (bytes: Uint8Array) => unknown, required: number): unknown[] => {
    const backing = new Uint8Array(required + 64);

    return [
        errorFrom(() => call(backing.subarray(0, required - 1))),
        errorFrom(() => call(backing.subarray(0, required))),
    ];
};

const expectShortRejected = (outcomes: unknown[]): void => {
    const [short, exact] = outcomes;
    expect(short).toBeInstanceOf(RangeError);
    expect(exact).toBeUndefined();
};

const withBuffer = (target: number, size: number): number => {
    const buffer = gl.genBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, size, null, gl.STATIC_DRAW);

    return buffer;
};

describe("pixel transfers", () => {
    it("rejects a readPixels destination shorter than the rectangle and leaves the bytes after it alone", async () => {
        const result = await inGlContext(() => {
            gl.clearColor(1, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            const backing = new Uint8Array(72).fill(7);

            const short = errorFrom(() => {
                gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, backing.subarray(0, 4));
            });

            const untouched = backing.every((byte) => byte === 7);

            const exact = errorFrom(() => {
                gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, backing.subarray(0, 64));
            });

            return { short, untouched, exact, tail: [...backing.subarray(64)], first: [...backing.subarray(0, 4)] };
        });

        expect(result.short).toBeInstanceOf(RangeError);
        expect(result.untouched).toBe(true);
        expect(result.exact).toBeUndefined();
        expect(result.first).toEqual([255, 0, 0, 255]);
        expect(result.tail).toEqual([7, 7, 7, 7, 7, 7, 7, 7]);
    });

    it("sizes readPixels destinations by the pack row length, skips and alignment", async () => {
        const result = await inGlContext(() => {
            const read = (width: number, height: number, format: number) => (bytes: Uint8Array) => {
                gl.readPixels(0, 0, width, height, format, gl.UNSIGNED_BYTE, bytes);
            };

            gl.pixelStorei(gl.PACK_ROW_LENGTH, 8);
            gl.pixelStorei(gl.PACK_SKIP_PIXELS, 1);
            gl.pixelStorei(gl.PACK_SKIP_ROWS, 1);
            const skipped = shortAndExact(read(4, 4, gl.RGBA), 148);
            gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
            gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
            gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
            gl.pixelStorei(gl.PACK_ALIGNMENT, 8);
            const aligned = shortAndExact(read(3, 2, gl.RGB), 25);
            gl.pixelStorei(gl.PACK_ALIGNMENT, 4);

            return { skipped, aligned, error: gl.getError() };
        });

        expectShortRejected(result.skipped);
        expectShortRejected(result.aligned);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("bounds readnPixels and getnTexImage destinations by their buffer size", async () => {
        const result = await inGlContext(() => {
            const texture = gl.genTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

            const readn = shortAndExact((bytes) => {
                gl.readnPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, 64, bytes);
            }, 64);

            const getn = shortAndExact((bytes) => {
                gl.getnTexImage(gl.TEXTURE_2D, 0, gl.RGBA, gl.UNSIGNED_BYTE, 64, bytes);
            }, 64);

            gl.deleteTexture(texture);

            return { readn, getn, error: gl.getError() };
        });

        expectShortRejected(result.readn);
        expectShortRejected(result.getn);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("sizes texture uploads by the unpack row length, skips, alignment, image height and packed types", async () => {
        const result = await inGlContext(() => {
            const upload2D = (width: number, height: number, format: number, type: number) => (bytes: Uint8Array) => {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, format, type, bytes);
            };

            gl.bindTexture(gl.TEXTURE_2D, gl.genTexture());
            const plain = shortAndExact(upload2D(4, 4, gl.RGBA, gl.UNSIGNED_BYTE), 64);
            const packed = shortAndExact(upload2D(4, 4, gl.RGB, gl.UNSIGNED_SHORT_5_6_5), 32);
            gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 8);
            gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 1);
            gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 1);
            const skipped = shortAndExact(upload2D(4, 4, gl.RGBA, gl.UNSIGNED_BYTE), 148);
            gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
            gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
            gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 8);
            const aligned = shortAndExact(upload2D(3, 2, gl.RGB, gl.UNSIGNED_BYTE), 25);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
            gl.bindTexture(gl.TEXTURE_3D, gl.genTexture());
            gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 3);
            gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, 1);

            const volume = shortAndExact((bytes) => {
                gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 2, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            }, 64);

            gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
            gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0);
            gl.bindTexture(gl.TEXTURE_1D, gl.genTexture());

            const line = shortAndExact((bytes) => {
                gl.texImage1D(gl.TEXTURE_1D, 0, gl.RGBA8, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            }, 16);

            const texture = gl.createTexture(gl.TEXTURE_2D);
            gl.textureStorage2D(texture, 1, gl.RGBA8, 4, 4);

            const direct = shortAndExact((bytes) => {
                gl.textureSubImage2D(texture, 0, 0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            }, 64);

            return { plain, packed, skipped, aligned, volume, line, direct, error: gl.getError() };
        });

        expectShortRejected(result.plain);
        expectShortRejected(result.packed);
        expectShortRejected(result.skipped);
        expectShortRejected(result.aligned);
        expectShortRejected(result.volume);
        expectShortRejected(result.line);
        expectShortRejected(result.direct);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("takes null pixels only where no data is read or a pixel buffer supplies them", async () => {
        const result = await inGlContext(() => {
            gl.bindTexture(gl.TEXTURE_2D, gl.genTexture());

            const allocate = errorFrom(() => {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            });

            const clientNull = errorFrom(() => {
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, null);
            });

            const unpackBuffer = withBuffer(gl.PIXEL_UNPACK_BUFFER, 64);

            const bufferNull = errorFrom(() => {
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, null);
            });

            gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, 0);
            gl.deleteBuffer(unpackBuffer);
            const packBuffer = withBuffer(gl.PIXEL_PACK_BUFFER, 64);

            const packNull = errorFrom(() => {
                gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, null);
            });

            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, 0);
            gl.deleteBuffer(packBuffer);

            return { allocate, clientNull, bufferNull, packNull, error: gl.getError() };
        });

        expect(result.allocate).toBeUndefined();
        expect(result.clientNull).toBeInstanceOf(RangeError);
        expect(result.bufferNull).toBeUndefined();
        expect(result.packNull).toBeUndefined();
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("refuses pixels whose format and type it cannot size", async () => {
        const thrown = await inGlContext(() => {
            gl.bindTexture(gl.TEXTURE_2D, gl.genTexture());

            return errorFrom(() => {
                gl.texImage2D(
                    gl.TEXTURE_2D,
                    0,
                    gl.RGBA8,
                    4,
                    4,
                    0,
                    UNKNOWN_ENUM,
                    gl.UNSIGNED_BYTE,
                    new Uint8Array(1024),
                );
            });
        });

        expect(thrown).toBeInstanceOf(RangeError);
    });

    it("bounds compressed uploads by their image size and the compressed block store", async () => {
        const result = await inGlContext(() => {
            gl.bindTexture(gl.TEXTURE_2D, gl.genTexture());

            const upload = shortAndExact((bytes) => {
                gl.compressedTexImage2D(gl.TEXTURE_2D, 0, COMPRESSED_RGBA8_ETC2_EAC, 4, 4, 0, 16, bytes);
            }, 16);

            const uploadError = gl.getError();
            gl.pixelStorei(gl.UNPACK_COMPRESSED_BLOCK_SIZE, 16);

            const blockStore = errorFrom(() => {
                gl.compressedTexSubImage2D(
                    gl.TEXTURE_2D,
                    0,
                    0,
                    0,
                    4,
                    4,
                    COMPRESSED_RGBA8_ETC2_EAC,
                    16,
                    new Uint8Array(16),
                );
            });

            gl.pixelStorei(gl.UNPACK_COMPRESSED_BLOCK_SIZE, 0);

            return { upload, uploadError, blockStore };
        });

        expectShortRejected(result.upload);
        expect(result.uploadError).toBe(gl.NO_ERROR);
        expect(result.blockStore).toBeInstanceOf(RangeError);
    });

    it("sizes clear values by one element of their format and type", async () => {
        const result = await inGlContext(() => {
            const texture = gl.createTexture(gl.TEXTURE_2D);
            gl.textureStorage2D(texture, 1, gl.RGBA8, 4, 4);

            const texel = shortAndExact((bytes) => {
                gl.clearTexImage(texture, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            }, 4);

            const zero = errorFrom(() => {
                gl.clearTexImage(texture, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            });

            withBuffer(gl.ARRAY_BUFFER, 64);

            const element = shortAndExact((bytes) => {
                gl.clearBufferData(gl.ARRAY_BUFFER, gl.R32F, gl.RED, gl.FLOAT, bytes);
            }, 4);

            return { texel, zero, element, error: gl.getError() };
        });

        expectShortRejected(result.texel);
        expect(result.zero).toBeUndefined();
        expectShortRejected(result.element);
        expect(result.error).toBe(gl.NO_ERROR);
    });
});

describe("buffer data", () => {
    it("rejects views shorter than the size they are passed with", async () => {
        const result = await inGlContext(() => {
            const buffer = withBuffer(gl.ARRAY_BUFFER, 64);

            const upload = shortAndExact((bytes) => {
                gl.bufferData(gl.ARRAY_BUFFER, 4096, bytes, gl.STATIC_DRAW);
            }, 4096);

            const update = shortAndExact((bytes) => {
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, 32, bytes);
            }, 32);

            const readback = shortAndExact((bytes) => {
                gl.getBufferSubData(gl.ARRAY_BUFFER, 0, 64, bytes);
            }, 64);

            const named = shortAndExact((bytes) => {
                gl.getNamedBufferSubData(buffer, 0, 64, bytes);
            }, 64);

            return { upload, update, readback, named, error: gl.getError() };
        });

        expectShortRejected(result.upload);
        expectShortRejected(result.update);
        expectShortRejected(result.readback);
        expectShortRejected(result.named);
        expect(result.error).toBe(gl.NO_ERROR);
    });
});

describe("input arrays", () => {
    it("rejects arrays shorter than their registry length", async () => {
        const result = await inGlContext(() => {
            const program = link(
                compile(
                    gl.VERTEX_SHADER,
                    "#version 330 core\nuniform mat4 uMatrices[2];\nvoid main() { gl_Position = uMatrices[0] * uMatrices[1] * vec4(1.0); }",
                ),
                compile(gl.FRAGMENT_SHADER, "#version 330 core\nout vec4 color;\nvoid main() { color = vec4(1.0); }"),
            );

            gl.useProgram(program);
            const location = gl.getUniformLocation(program, "uMatrices");

            const matrices = [
                errorFrom(() => {
                    gl.uniformMatrix4fv(location, 2, false, new Float32Array(31));
                }),
                errorFrom(() => {
                    gl.uniformMatrix4fv(location, 2, false, new Float32Array(32));
                }),
            ];

            gl.useProgram(0);
            gl.deleteProgram(program);
            const buffer = gl.genBuffer();

            const names = [
                errorFrom(() => {
                    gl.deleteBuffers(2, [buffer]);
                }),
                errorFrom(() => {
                    gl.deleteBuffers(1, [buffer]);
                }),
            ];

            const vector = [
                errorFrom(() => {
                    gl.vertexAttrib4fv(0, [1, 2, 3]);
                }),
                errorFrom(() => {
                    gl.vertexAttrib4fv(0, [1, 2, 3, 4]);
                }),
            ];

            const viewports = [
                errorFrom(() => {
                    gl.viewportArrayv(0, 2, new Float32Array(7));
                }),
                errorFrom(() => {
                    gl.viewportArrayv(0, 2, new Float32Array([0, 0, 4, 4, 0, 0, 4, 4]));
                }),
            ];

            return { matrices, names, vector, viewports, error: gl.getError() };
        });

        expectShortRejected(result.matrices);
        expectShortRejected(result.names);
        expectShortRejected(result.vector);
        expectShortRejected(result.viewports);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("sizes parameter arrays by the parameter they set", async () => {
        const result = await inGlContext(() => {
            gl.bindTexture(gl.TEXTURE_2D, gl.genTexture());
            const sampler = gl.genSampler();

            const border = [
                errorFrom(() => {
                    gl.texParameteriv(gl.TEXTURE_2D, gl.TEXTURE_BORDER_COLOR, [0]);
                }),
                errorFrom(() => {
                    gl.texParameteriv(gl.TEXTURE_2D, gl.TEXTURE_BORDER_COLOR, [0, 0, 0, 0]);
                }),
            ];

            const filter = errorFrom(() => {
                gl.texParameteriv(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, [gl.LINEAR]);
            });

            const samplerBorder = [
                errorFrom(() => {
                    gl.samplerParameterfv(sampler, gl.TEXTURE_BORDER_COLOR, [0, 0, 0]);
                }),
                errorFrom(() => {
                    gl.samplerParameterfv(sampler, gl.TEXTURE_BORDER_COLOR, [0, 0, 0, 0]);
                }),
            ];

            const outer = [
                errorFrom(() => {
                    gl.patchParameterfv(gl.PATCH_DEFAULT_OUTER_LEVEL, [1, 1, 1]);
                }),
                errorFrom(() => {
                    gl.patchParameterfv(gl.PATCH_DEFAULT_OUTER_LEVEL, [1, 1, 1, 1]);
                }),
            ];

            const inner = errorFrom(() => {
                gl.patchParameterfv(gl.PATCH_DEFAULT_INNER_LEVEL, [1, 1]);
            });

            const fade = errorFrom(() => {
                gl.pointParameterfv(gl.POINT_FADE_THRESHOLD_SIZE, [1]);
            });

            const unknownPoint = errorFrom(() => {
                gl.pointParameterfv(UNKNOWN_ENUM, [1]);
            });

            return { border, filter, samplerBorder, outer, inner, fade, unknownPoint, error: gl.getError() };
        });

        expectShortRejected(result.border);
        expect(result.filter).toBeUndefined();
        expectShortRejected(result.samplerBorder);
        expectShortRejected(result.outer);
        expect(result.inner).toBeUndefined();
        expect(result.fade).toBeUndefined();
        expect(result.unknownPoint).toBeInstanceOf(RangeError);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("sizes clear values by the buffer they clear", async () => {
        const result = await inGlContext(() => {
            const color = [
                errorFrom(() => {
                    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0]);
                }),
                errorFrom(() => {
                    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
                }),
            ];

            const depth = errorFrom(() => {
                gl.clearBufferfv(gl.DEPTH, 0, [1]);
            });

            return { color, depth, error: gl.getError() };
        });

        expectShortRejected(result.color);
        expect(result.depth).toBeUndefined();
        expect(result.error).toBe(gl.NO_ERROR);
    });
});

describe("argument memory", () => {
    it("sizes typed arrays and views by their memory, not by properties defined on them", async () => {
        const result = await inGlContext(() => {
            withBuffer(gl.ARRAY_BUFFER, 64);
            const backing = new Uint8Array(4096);
            const bytes = backing.subarray(0, 16);
            Object.defineProperty(bytes, "byteLength", { value: 4096 });

            const upload = errorFrom(() => {
                gl.bufferData(gl.ARRAY_BUFFER, 4096, bytes, gl.STATIC_DRAW);
            });

            const view = new DataView(backing.buffer, 0, 16);
            Object.defineProperty(view, "byteLength", { value: 4096 });

            const update = errorFrom(() => {
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, 64, view);
            });

            const pixels = new Uint8Array(72).fill(7);
            const destination = pixels.subarray(0, 4);
            Object.setPrototypeOf(destination, { byteLength: 64 });

            const readback = errorFrom(() => {
                gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, destination);
            });

            const floats = new Float32Array(16);
            const matrix = floats.subarray(0, 4);
            Object.defineProperty(matrix, "length", { value: 16 });

            const uniform = errorFrom(() => {
                gl.uniformMatrix4fv(0, 1, false, matrix);
            });

            return { upload, update, readback, untouched: pixels.subarray(4).every((byte) => byte === 7), uniform };
        });

        expect(result.upload).toBeInstanceOf(RangeError);
        expect(result.update).toBeInstanceOf(RangeError);
        expect(result.readback).toBeInstanceOf(RangeError);
        expect(result.untouched).toBe(true);
        expect(result.uniform).toBeInstanceOf(RangeError);
    });

    it("reads each element of an array argument once", async () => {
        const reads = await inGlContext(() => {
            gl.bindVertexArray(gl.genVertexArray());
            withBuffer(gl.ARRAY_BUFFER, 48);
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
            gl.enableVertexAttribArray(0);
            let count = 0;
            const counts: number[] = [];

            Object.defineProperty(counts, 0, {
                enumerable: true,
                get: () => {
                    count += 1;

                    return count === 1 ? 3 : 1_000_000;
                },
            });

            gl.multiDrawArrays(gl.POINTS, [0], counts, 1);
            gl.disableVertexAttribArray(0);
            gl.bindVertexArray(0);

            return count;
        });

        expect(reads).toBe(1);
    });
});

describe("strings", () => {
    it("rejects source counts and lengths past the strings given", async () => {
        const source = "void main() {}";

        const result = await inGlContext(() => {
            const shader = gl.createShader(gl.VERTEX_SHADER);

            const count = errorFrom(() => {
                gl.shaderSource(shader, 2, [source], null);
            });

            const lengths = [
                errorFrom(() => {
                    gl.shaderSource(shader, 1, [source], [source.length + 1]);
                }),
                errorFrom(() => {
                    gl.shaderSource(shader, 1, [source], [source.length]);
                }),
            ];

            const terminated = errorFrom(() => {
                gl.shaderSource(shader, 1, [source], [-1]);
            });

            const program = gl.createProgram();

            const varyings = errorFrom(() => {
                gl.transformFeedbackVaryings(program, 2, ["position"], gl.INTERLEAVED_ATTRIBS);
            });

            const buffer = withBuffer(gl.ARRAY_BUFFER, 4);

            const labels = [
                errorFrom(() => {
                    gl.objectLabel(gl.BUFFER, buffer, 6, "label");
                }),
                errorFrom(() => {
                    gl.objectLabel(gl.BUFFER, buffer, 5, "label");
                }),
            ];

            const terminatedLabel = errorFrom(() => {
                gl.objectLabel(gl.BUFFER, buffer, -1, "label");
            });

            return { count, lengths, terminated, varyings, labels, terminatedLabel, error: gl.getError() };
        });

        expect(result.count).toBeInstanceOf(RangeError);
        expectShortRejected(result.lengths);
        expect(result.terminated).toBeUndefined();
        expect(result.varyings).toBeInstanceOf(RangeError);
        expectShortRejected(result.labels);
        expect(result.terminatedLabel).toBeUndefined();
        expect(result.error).toBe(gl.NO_ERROR);
    });
});

describe("byte offsets", () => {
    it("refuses a vertex attribute offset with no array buffer bound", async () => {
        const result = await inGlContext(() => {
            const unbound = errorFrom(() => {
                gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0x10_00);
            });

            const buffer = withBuffer(gl.ARRAY_BUFFER, 64);

            const bound = errorFrom(() => {
                gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 16);
            });

            gl.deleteBuffer(buffer);

            return { unbound, bound };
        }, Gdk.GLAPI.GLES);

        expect(result.unbound).toBeInstanceOf(RangeError);
        expect(result.bound).toBeUndefined();
    });

    it("refuses indexed draws with no element array buffer bound", async () => {
        const result = await inGlContext(() => {
            const unbound = errorFrom(() => {
                gl.drawElements(gl.TRIANGLES, 0, gl.UNSIGNED_SHORT, 0x10_00);
            });

            const elements = withBuffer(gl.ELEMENT_ARRAY_BUFFER, 6);

            const bound = errorFrom(() => {
                gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_SHORT, 0);
            });

            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, 0);
            gl.deleteBuffer(elements);

            return { unbound, bound, error: gl.getError() };
        }, Gdk.GLAPI.GLES);

        expect(result.unbound).toBeInstanceOf(RangeError);
        expect(result.bound).toBeUndefined();
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("refuses draws while an enabled attribute has lost its buffer", async () => {
        const result = await inGlContext(() => {
            const buffer = withBuffer(gl.ARRAY_BUFFER, 64);
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0x10_00);
            gl.deleteBuffer(buffer);
            gl.enableVertexAttribArray(0);

            const deleted = errorFrom(() => {
                gl.drawArrays(gl.TRIANGLES, 0, 0);
            });

            withBuffer(gl.ARRAY_BUFFER, 48);
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

            const rebound = errorFrom(() => {
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            });

            gl.disableVertexAttribArray(0);

            return { deleted, rebound, error: gl.getError() };
        }, Gdk.GLAPI.GLES);

        expect(result.deleted).toBeInstanceOf(RangeError);
        expect(result.rebound).toBeUndefined();
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("refuses draws from a vertex buffer binding with no buffer", async () => {
        const thrown = await inGlContext(() => {
            gl.bindVertexArray(gl.genVertexArray());
            gl.bindVertexBuffer(0, 0, 0x10_00, 16);
            gl.vertexAttribFormat(1, 4, gl.FLOAT, false, 0);
            gl.vertexAttribBinding(1, 0);
            gl.enableVertexAttribArray(1);

            const error = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 0);
            });

            gl.disableVertexAttribArray(1);
            gl.bindVertexArray(0);

            return error;
        });

        expect(thrown).toBeInstanceOf(RangeError);
    });

    it("refuses indirect draws with no indirect buffer bound and short draw arrays", async () => {
        const result = await inGlContext(() => {
            gl.bindVertexArray(gl.genVertexArray());

            const arrays = errorFrom(() => {
                gl.drawArraysIndirect(gl.TRIANGLES, 0);
            });

            const elements = errorFrom(() => {
                gl.drawElementsIndirect(gl.TRIANGLES, gl.UNSIGNED_SHORT, 0);
            });

            const multi = errorFrom(() => {
                gl.multiDrawArrays(gl.TRIANGLES, [0], [0], 2);
            });

            gl.bindVertexArray(0);

            return { arrays, elements, multi };
        });

        expect(result.arrays).toBeInstanceOf(RangeError);
        expect(result.elements).toBeInstanceOf(RangeError);
        expect(result.multi).toBeInstanceOf(RangeError);
    });
});

describe("buffer mappings", () => {
    it("omits the commands that return a mapped address", () => {
        expect(gl).not.toHaveProperty("mapBuffer");
        expect(gl).not.toHaveProperty("mapBufferRange");
        expect(gl).not.toHaveProperty("mapNamedBuffer");
        expect(gl).not.toHaveProperty("mapNamedBufferRange");
    });

    it("omits the image queries whose size depends on texture state", () => {
        expect(gl).not.toHaveProperty("getTexImage");
        expect(gl).not.toHaveProperty("getCompressedTexImage");
    });
});

describe("queries", () => {
    it("returns the first value of a property that has several", async () => {
        const result = await inGlContext(() => {
            const program = link(
                compile(
                    gl.COMPUTE_SHADER,
                    "#version 430 core\nlayout(local_size_x = 3, local_size_y = 5, local_size_z = 7) in;\nvoid main() {}",
                ),
            );

            const workGroup = gl.getProgramiv(program, gl.COMPUTE_WORK_GROUP_SIZE);
            const texture = gl.createTexture(gl.TEXTURE_2D);
            gl.textureParameteriv(texture, gl.TEXTURE_SWIZZLE_RGBA, [gl.BLUE, gl.GREEN, gl.RED, gl.ALPHA]);
            const swizzle = gl.getTextureParameteriv(texture, gl.TEXTURE_SWIZZLE_RGBA);
            gl.vertexAttribI4i(0, 9, 8, 7, 6);
            const current = gl.getVertexAttribIiv(0, gl.CURRENT_VERTEX_ATTRIB);
            gl.deleteProgram(program);
            gl.deleteTexture(texture);

            return { workGroup, swizzle, current, error: gl.getError() };
        });

        expect(result.workGroup).toBe(3);
        expect(result.swizzle).toBe(gl.BLUE);
        expect(result.current).toBe(9);
        expect(result.error).toBe(gl.NO_ERROR);
    });
});
