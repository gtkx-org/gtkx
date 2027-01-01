import * as Gdk from "@gtkx/gi/gdk";
import * as gl from "@gtkx/gl";
import { GtkGLArea } from "@gtkx/jsx/gtk";
import { t } from "@gtkx/runtime/internal";
import { render, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { trackedContexts } from "../src/state.js";
import { compile, errorFrom, inGlContext, link } from "./helpers/gl-context.js";

const VERTEX_BYTES = 16;

const VERTEX_SOURCE = `#version 330 core
layout(location = 0) in vec4 position;
layout(location = 1) in vec4 color;
out vec4 tint;
void main() { tint = color; gl_Position = position; }`;

const FRAGMENT_SOURCE = `#version 330 core
in vec4 tint;
out vec4 result;
void main() { result = tint; }`;

const embeddedForms: Record<string, (mode: number) => void> = {
    drawElements: (mode) => gl.drawElements(mode, 4, gl.UNSIGNED_SHORT, 0),
    drawElementsBaseVertex: (mode) => gl.drawElementsBaseVertex(mode, 4, gl.UNSIGNED_SHORT, 0, 0),
    drawElementsInstanced: (mode) => gl.drawElementsInstanced(mode, 4, gl.UNSIGNED_SHORT, 0, 1),
    drawElementsInstancedBaseVertex: (mode) => gl.drawElementsInstancedBaseVertex(mode, 4, gl.UNSIGNED_SHORT, 0, 1, 0),
    drawRangeElements: (mode) => gl.drawRangeElements(mode, 0, 2, 4, gl.UNSIGNED_SHORT, 0),
    drawRangeElementsBaseVertex: (mode) => gl.drawRangeElementsBaseVertex(mode, 0, 2, 4, gl.UNSIGNED_SHORT, 0, 0),
};

const desktopForms: Record<string, (mode: number) => void> = {
    ...embeddedForms,
    drawElementsInstancedBaseInstance: (mode) =>
        gl.drawElementsInstancedBaseInstance(mode, 4, gl.UNSIGNED_SHORT, 0, 1, 0),
    drawElementsInstancedBaseVertexBaseInstance: (mode) =>
        gl.drawElementsInstancedBaseVertexBaseInstance(mode, 4, gl.UNSIGNED_SHORT, 0, 1, 0, 0),
    multiDrawElements: (mode) => gl.multiDrawElements(mode, [3, 4], gl.UNSIGNED_SHORT, [0, 0], 2),
    multiDrawElementsBaseVertex: (mode) =>
        gl.multiDrawElementsBaseVertex(mode, [3, 4], gl.UNSIGNED_SHORT, [0, 0], 2, [0, 0]),
    drawElementsIndirect: (mode) => gl.drawElementsIndirect(mode, gl.UNSIGNED_SHORT, 0),
    multiDrawElementsIndirect: (mode) => gl.multiDrawElementsIndirect(mode, gl.UNSIGNED_SHORT, 0, 1, 0),
};

const countForms: Record<string, (mode: number) => void> = {
    multiDrawElementsIndirectCount: (mode) => gl.multiDrawElementsIndirectCount(mode, gl.UNSIGNED_SHORT, 0, 0, 1, 0),
};

const vertexArray = (): number => {
    const array = gl.genVertexArray();
    gl.bindVertexArray(array);

    return array;
};

const attribute = (index: number, vertices: number, divisor = 0): number => {
    const buffer = gl.genBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices * VERTEX_BYTES, new Float32Array(vertices * 4), gl.STATIC_DRAW);
    gl.vertexAttribPointer(index, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(index, divisor);
    gl.enableVertexAttribArray(index);

    return buffer;
};

const elementData = (data: Uint8Array | Uint16Array | Uint32Array): number => {
    const buffer = gl.genBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.byteLength, data, gl.STATIC_DRAW);

    return buffer;
};

const elements = (indices: number[]): number => elementData(new Uint16Array(indices));

const commandBuffer = (target: number, words: number[]): number => {
    const buffer = gl.genBuffer();
    const data = new Uint32Array(words);
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data.byteLength, data, gl.STATIC_DRAW);

    return buffer;
};

const hasCountDraws = (): boolean => Number.parseFloat(gl.getString(gl.VERSION)) >= 4.6;

const refusedForms = (forms: Record<string, (mode: number) => void>, mode: number): string[] =>
    Object.keys(forms).filter(
        (name) =>
            errorFrom(() => {
                forms[name]?.(mode);
            }) !== undefined,
    );

describe("indexed draws", () => {
    it("refuses an index count past the end of the element array buffer", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 4);
            elements([0, 1, 2]);

            return {
                exact: errorFrom(() => {
                    gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_SHORT, 0);
                }),
                longer: errorFrom(() => {
                    gl.drawElements(gl.TRIANGLES, 4, gl.UNSIGNED_SHORT, 0);
                }),
                shifted: errorFrom(() => {
                    gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_SHORT, 2);
                }),
                misaligned: errorFrom(() => {
                    gl.drawElements(gl.TRIANGLES, 1, gl.UNSIGNED_SHORT, 1);
                }),
            };
        });

        expect(result.exact).toBeUndefined();
        expect(result.longer).toBeInstanceOf(RangeError);
        expect(result.shifted).toBeInstanceOf(RangeError);
        expect(result.misaligned).toBeInstanceOf(RangeError);
    });

    it("refuses an index past the buffer of each enabled attribute", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 5);
            const small = attribute(1, 4);
            elements([0, 3, 4]);

            const draw = (): unknown =>
                errorFrom(() => {
                    gl.drawElements(gl.POINTS, 2, gl.UNSIGNED_SHORT, 0);
                });

            const drawAll = (): unknown =>
                errorFrom(() => {
                    gl.drawElements(gl.POINTS, 3, gl.UNSIGNED_SHORT, 0);
                });

            const withinBoth = draw();
            const pastSecond = drawAll();
            gl.disableVertexAttribArray(1);
            const secondDisabled = drawAll();
            gl.enableVertexAttribArray(1);
            gl.bindBuffer(gl.ARRAY_BUFFER, small);
            gl.bufferData(gl.ARRAY_BUFFER, 5 * VERTEX_BYTES, null, gl.STATIC_DRAW);
            const secondGrown = drawAll();
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, VERTEX_BYTES);
            const pastFirst = drawAll();

            return { withinBoth, pastSecond, secondDisabled, secondGrown, pastFirst };
        });

        expect(result.withinBoth).toBeUndefined();
        expect(result.pastSecond).toBeInstanceOf(RangeError);
        expect(result.secondDisabled).toBeUndefined();
        expect(result.secondGrown).toBeUndefined();
        expect(result.pastFirst).toBeInstanceOf(RangeError);
    });

    it("skips the restart index only while primitive restart is enabled", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 3);
            elements([0, 1, 2, 0xff_ff, 2, 1, 0]);

            const disabled = errorFrom(() => {
                gl.drawElements(gl.TRIANGLE_STRIP, 7, gl.UNSIGNED_SHORT, 0);
            });

            gl.enable(gl.PRIMITIVE_RESTART_FIXED_INDEX);

            const enabled = errorFrom(() => {
                gl.drawElements(gl.TRIANGLE_STRIP, 7, gl.UNSIGNED_SHORT, 0);
            });

            gl.disable(gl.PRIMITIVE_RESTART_FIXED_INDEX);

            return { disabled, enabled };
        });

        expect(result.disabled).toBeInstanceOf(RangeError);
        expect(result.enabled).toBeUndefined();
    });

    it.each([
        ["8-bit", new Uint8Array([0, 1, 2, 200, 2, 1, 0]), gl.UNSIGNED_BYTE, 200],
        ["16-bit", new Uint16Array([0, 1, 2, 1000, 2, 1, 0]), gl.UNSIGNED_SHORT, 1000],
        ["32-bit", new Uint32Array([0, 1, 2, 0xff_ff, 2, 1, 0]), gl.UNSIGNED_INT, 0xff_ff],
        ["the largest 32-bit", new Uint32Array([0, 1, 2, 0xff_ff_ff_ff, 2, 1, 0]), gl.UNSIGNED_INT, 0xff_ff_ff_ff],
    ])("skips a chosen %s restart index", async (_name, indices, type, restart) => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 3);
            elementData(indices);

            const draw = (): unknown =>
                errorFrom(() => {
                    gl.drawElements(gl.TRIANGLE_STRIP, 7, type, 0);
                });

            gl.primitiveRestartIndex(restart);
            const disabled = draw();
            gl.enable(gl.PRIMITIVE_RESTART);
            const enabled = [draw(), gl.getError()];
            gl.primitiveRestartIndex(restart - 1);
            const changed = draw();

            return { disabled, enabled, changed };
        });

        expect(result.disabled).toBeInstanceOf(RangeError);
        expect(result.enabled).toEqual([undefined, gl.NO_ERROR]);
        expect(result.changed).toBeInstanceOf(RangeError);
    });

    it("refuses other indices past the vertex buffer while a restart index is chosen", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 3);
            gl.enable(gl.PRIMITIVE_RESTART);
            gl.primitiveRestartIndex(1000);

            const draw = (indices: number[], baseVertex = 0): unknown => {
                elements(indices);

                return errorFrom(() => {
                    gl.drawElementsBaseVertex(gl.POINTS, indices.length, gl.UNSIGNED_SHORT, 0, baseVertex);
                });
            };

            const beside = draw([0, 1000, 3]);
            const largest = draw([0, 1000, 0xff_ff]);
            const afterBaseVertex = draw([999], 1);
            const beforeBaseVertex = draw([0, 1000], 2);
            gl.primitiveRestartIndex(0xff_ff_ff_ff);
            const wider = draw([0, 0xff_ff]);

            return { beside, largest, afterBaseVertex, beforeBaseVertex, wider };
        });

        expect(result.beside).toBeInstanceOf(RangeError);
        expect(result.largest).toBeInstanceOf(RangeError);
        expect(result.afterBaseVertex).toBeInstanceOf(RangeError);
        expect(result.beforeBaseVertex).toBeUndefined();
        expect(result.wider).toBeInstanceOf(RangeError);
    });

    it("uses the fixed restart index while both restart modes are enabled", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 3);
            gl.enable(gl.PRIMITIVE_RESTART);
            gl.primitiveRestartIndex(1000);
            gl.enable(gl.PRIMITIVE_RESTART_FIXED_INDEX);

            const draw = (indices: number[]): unknown => {
                elements(indices);

                return errorFrom(() => {
                    gl.drawElements(gl.POINTS, indices.length, gl.UNSIGNED_SHORT, 0);
                });
            };

            return { fixed: draw([0, 0xff_ff]), chosen: draw([0, 1000]) };
        });

        expect(result.fixed).toBeUndefined();
        expect(result.chosen).toBeInstanceOf(RangeError);
    });

    it.each([
        ["desktop OpenGL", Gdk.GLAPI.GL],
        ["OpenGL ES", Gdk.GLAPI.GLES],
    ])("refuses patches whose restart index is past the vertex buffer in %s", async (_name, api) => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 3);
            elements([0, 1, 2, 0xff_ff]);
            const forms = api === Gdk.GLAPI.GL ? { ...desktopForms } : embeddedForms;

            if (api === Gdk.GLAPI.GL) {
                commandBuffer(gl.DRAW_INDIRECT_BUFFER, [4, 1, 0, 0, 0]);
            }

            if (api === Gdk.GLAPI.GL && hasCountDraws()) {
                commandBuffer(gl.PARAMETER_BUFFER, [1]);
                Object.assign(forms, countForms);
            }

            gl.enable(gl.PRIMITIVE_RESTART_FIXED_INDEX);

            return {
                names: Object.keys(forms),
                strips: refusedForms(forms, gl.TRIANGLE_STRIP),
                patches: refusedForms(forms, gl.PATCHES),
            };
        }, api);

        expect(result.strips).toEqual([]);
        expect(result.patches).toEqual(result.names);
    });

    it("refuses patches whose chosen restart index is past the vertex buffer", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 3);
            elements([0, 1, 2, 0xff_ff]);
            gl.enable(gl.PRIMITIVE_RESTART);
            gl.primitiveRestartIndex(0xff_ff);

            const draw = (count: number): unknown =>
                errorFrom(() => {
                    gl.drawElements(gl.PATCHES, count, gl.UNSIGNED_SHORT, 0);
                });

            return { within: draw(3), restart: draw(4) };
        });

        expect(result.within).toBeUndefined();
        expect(result.restart).toBeInstanceOf(RangeError);
    });
});

describe("array draws", () => {
    it("refuses a vertex range past the end of a vertex buffer", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 4);

            const exact = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 4);
            });

            const longer = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 5);
            });

            const shifted = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 1, 4);
            });

            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 2 * VERTEX_BYTES, VERTEX_BYTES);

            const strided = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 3);
            });

            const negative = errorFrom(() => {
                gl.drawArrays(gl.POINTS, -1, 1);
            });

            return { exact, longer, shifted, strided, negative };
        });

        expect(result.exact).toBeUndefined();
        expect(result.longer).toBeInstanceOf(RangeError);
        expect(result.shifted).toBeInstanceOf(RangeError);
        expect(result.strided).toBeInstanceOf(RangeError);
        expect(result.negative).toBeInstanceOf(RangeError);
    });

    it("refuses an instanced attribute with too few instances", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 3);
            attribute(1, 2, 1);

            const exact = errorFrom(() => {
                gl.drawArraysInstanced(gl.POINTS, 0, 3, 2);
            });

            const more = errorFrom(() => {
                gl.drawArraysInstanced(gl.POINTS, 0, 3, 3);
            });

            const based = errorFrom(() => {
                gl.drawArraysInstancedBaseInstance(gl.POINTS, 0, 3, 2, 1);
            });

            gl.vertexAttribDivisor(1, 2);

            const divided = errorFrom(() => {
                gl.drawArraysInstanced(gl.POINTS, 0, 3, 4);
            });

            const pastDivided = errorFrom(() => {
                gl.drawArraysInstanced(gl.POINTS, 0, 3, 5);
            });

            return { exact, more, based, divided, pastDivided };
        });

        expect(result.exact).toBeUndefined();
        expect(result.more).toBeInstanceOf(RangeError);
        expect(result.based).toBeInstanceOf(RangeError);
        expect(result.divided).toBeUndefined();
        expect(result.pastDivided).toBeInstanceOf(RangeError);
    });

    it("refuses indirect commands that read past a vertex buffer", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            attribute(0, 4);
            commandBuffer(gl.DRAW_INDIRECT_BUFFER, [4, 1, 0, 0, 5, 1, 0, 0]);

            return {
                first: errorFrom(() => {
                    gl.drawArraysIndirect(gl.POINTS, 0);
                }),
                second: errorFrom(() => {
                    gl.drawArraysIndirect(gl.POINTS, 16);
                }),
                pastBuffer: errorFrom(() => {
                    gl.multiDrawArraysIndirect(gl.POINTS, 16, 2, 0);
                }),
            };
        });

        expect(result.first).toBeUndefined();
        expect(result.second).toBeInstanceOf(RangeError);
        expect(result.pastBuffer).toBeInstanceOf(RangeError);
    });
});

describe("buffer changes", () => {
    it("refuses a draw after its buffers were made smaller", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            const vertices = attribute(0, 4);
            const indices = elements([0, 1, 2, 3]);

            const before = [
                errorFrom(() => {
                    gl.drawArrays(gl.POINTS, 0, 4);
                }),
                errorFrom(() => {
                    gl.drawElements(gl.POINTS, 4, gl.UNSIGNED_SHORT, 0);
                }),
            ];

            gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
            gl.bufferData(gl.ARRAY_BUFFER, 2 * VERTEX_BYTES, null, gl.STATIC_DRAW);

            const vertexShrunk = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 4);
            });

            gl.bufferData(gl.ARRAY_BUFFER, 4 * VERTEX_BYTES, null, gl.STATIC_DRAW);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, 4, new Uint16Array([0, 1]), gl.STATIC_DRAW);

            const indexShrunk = errorFrom(() => {
                gl.drawElements(gl.POINTS, 4, gl.UNSIGNED_SHORT, 0);
            });

            gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, 4, new Uint16Array([0, 7]));

            const indexRewritten = errorFrom(() => {
                gl.drawElements(gl.POINTS, 2, gl.UNSIGNED_SHORT, 0);
            });

            return { before, vertexShrunk, indexShrunk, indexRewritten };
        });

        expect(result.before).toEqual([undefined, undefined]);
        expect(result.vertexShrunk).toBeInstanceOf(RangeError);
        expect(result.indexShrunk).toBeInstanceOf(RangeError);
        expect(result.indexRewritten).toBeInstanceOf(RangeError);
    });

    it("draws from buffers deleted while another vertex array was bound", async () => {
        const result = await inGlContext(() => {
            const array = vertexArray();
            const buffers = [attribute(0, 4), elements([0, 1, 2, 9])];
            gl.bindVertexArray(0);
            gl.deleteBuffers(2, buffers);
            const reused = elementData(new Uint16Array(64));
            gl.bindVertexArray(array);

            const draws = {
                arrays: errorFrom(() => {
                    gl.drawArrays(gl.POINTS, 0, 4);
                }),
                indexed: errorFrom(() => {
                    gl.drawElements(gl.POINTS, 3, gl.UNSIGNED_SHORT, 0);
                }),
                error: gl.getError(),
            };

            const refused = [
                () => {
                    gl.drawArrays(gl.POINTS, 0, 5);
                },
                () => {
                    gl.drawElements(gl.POINTS, 4, gl.UNSIGNED_SHORT, 0);
                },
                () => {
                    gl.drawElements(gl.POINTS, 5, gl.UNSIGNED_SHORT, 0);
                },
                () => {
                    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, 2, new Uint16Array(1), gl.STATIC_DRAW);
                },
            ].map(errorFrom);

            gl.disableVertexAttribArray(0);

            return { draws, refused, isNameReused: buffers.includes(reused) };
        });

        expect(result.draws).toEqual({ arrays: undefined, indexed: undefined, error: gl.NO_ERROR });
        expect(result.refused.every((error) => error instanceof RangeError)).toBe(true);
        expect(result.isNameReused).toBe(true);
    });

    it("refuses a draw from a buffer deleted while its vertex array was bound", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            const vertices = attribute(0, 4);
            const indices = elements([0, 1, 2]);
            gl.deleteBuffer(vertices);

            const arrays = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 1);
            });

            gl.disableVertexAttribArray(0);
            gl.deleteBuffer(indices);

            const indexed = errorFrom(() => {
                gl.drawElements(gl.POINTS, 1, gl.UNSIGNED_SHORT, 0);
            });

            return { arrays, indexed };
        });

        expect(result.arrays).toBeInstanceOf(RangeError);
        expect(result.indexed).toBeInstanceOf(RangeError);
    });

    it("takes a deleted buffer from the vertex array that other code bound", async () => {
        const result = await inGlContext(() => {
            const bindOutside = t.bind(gl.LIB, "glBindVertexArray", [t.uint32], t.void);
            const lost = vertexArray();
            const buffer = attribute(0, 4);
            const kept = vertexArray();
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
            gl.enableVertexAttribArray(0);
            bindOutside(lost);
            gl.deleteBuffer(buffer);

            const [fromKept, fromLost] = [kept, lost].map((array) => {
                gl.bindVertexArray(array);

                const error = errorFrom(() => {
                    gl.drawArrays(gl.POINTS, 0, 4);
                });

                gl.disableVertexAttribArray(0);

                return error;
            });

            return { fromKept, fromLost, error: gl.getError() };
        });

        expect(result.fromKept).toBeUndefined();
        expect(result.fromLost).toBeInstanceOf(RangeError);
        expect(result.error).toBe(gl.NO_ERROR);
    });

    it("refuses buffers it did not create and index buffers bound as other data", async () => {
        const result = await inGlContext(() => {
            const indices = elements([0]);

            const foreign = errorFrom(() => {
                gl.bindBuffer(gl.ARRAY_BUFFER, 0x7f_ff_ff);
            });

            const asVertices = errorFrom(() => {
                gl.bindBuffer(gl.ARRAY_BUFFER, indices);
            });

            const asCopySource = errorFrom(() => {
                gl.bindBuffer(gl.COPY_READ_BUFFER, indices);
            });

            const other = gl.genBuffer();
            gl.bindBuffer(gl.UNIFORM_BUFFER, other);

            const asIndices = errorFrom(() => {
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, other);
            });

            return { foreign, asVertices, asCopySource, asIndices };
        });

        expect(result.foreign).toBeInstanceOf(RangeError);
        expect(result.asVertices).toBeInstanceOf(RangeError);
        expect(result.asCopySource).toBeUndefined();
        expect(result.asIndices).toBeInstanceOf(RangeError);
    });
});

describe("draw forms", () => {
    it("passes a draw of each form within its buffers", async () => {
        const { outcomes, hasCountForms } = await inGlContext(() => {
            const hasCountForms = hasCountDraws();

            const program = link(
                compile(gl.VERTEX_SHADER, VERTEX_SOURCE),
                compile(gl.FRAGMENT_SHADER, FRAGMENT_SOURCE),
            );

            gl.useProgram(program);
            vertexArray();
            attribute(0, 4);
            attribute(1, 2, 1);
            elements([0, 1, 2, 3]);
            commandBuffer(gl.DRAW_INDIRECT_BUFFER, [3, 2, 0, 0, 3, 1, 1, 0, 1]);

            const countForms: Record<string, () => void> = {
                multiDrawArraysIndirectCount: () => gl.multiDrawArraysIndirectCount(gl.POINTS, 0, 0, 1, 0),
                multiDrawElementsIndirectCount: () =>
                    gl.multiDrawElementsIndirectCount(gl.POINTS, gl.UNSIGNED_SHORT, 16, 0, 1, 0),
            };

            if (hasCountForms) {
                commandBuffer(gl.PARAMETER_BUFFER, [1]);
            }

            const forms: Record<string, () => void> = {
                drawArrays: () => gl.drawArrays(gl.POINTS, 0, 4),
                drawArraysInstanced: () => gl.drawArraysInstanced(gl.POINTS, 0, 4, 2),
                drawArraysInstancedBaseInstance: () => gl.drawArraysInstancedBaseInstance(gl.POINTS, 0, 4, 1, 1),
                multiDrawArrays: () => gl.multiDrawArrays(gl.POINTS, [0, 1], [4, 3], 2),
                drawElements: () => gl.drawElements(gl.POINTS, 4, gl.UNSIGNED_SHORT, 0),
                drawElementsBaseVertex: () => gl.drawElementsBaseVertex(gl.POINTS, 3, gl.UNSIGNED_SHORT, 0, 1),
                drawElementsInstanced: () => gl.drawElementsInstanced(gl.POINTS, 4, gl.UNSIGNED_SHORT, 0, 2),
                drawElementsInstancedBaseInstance: () =>
                    gl.drawElementsInstancedBaseInstance(gl.POINTS, 4, gl.UNSIGNED_SHORT, 0, 1, 1),
                drawElementsInstancedBaseVertex: () =>
                    gl.drawElementsInstancedBaseVertex(gl.POINTS, 3, gl.UNSIGNED_SHORT, 0, 2, 1),
                drawElementsInstancedBaseVertexBaseInstance: () =>
                    gl.drawElementsInstancedBaseVertexBaseInstance(gl.POINTS, 3, gl.UNSIGNED_SHORT, 0, 1, 1, 1),
                drawRangeElements: () => gl.drawRangeElements(gl.POINTS, 0, 3, 4, gl.UNSIGNED_SHORT, 0),
                drawRangeElementsBaseVertex: () =>
                    gl.drawRangeElementsBaseVertex(gl.POINTS, 0, 2, 3, gl.UNSIGNED_SHORT, 0, 1),
                multiDrawElements: () => gl.multiDrawElements(gl.POINTS, [4, 2], gl.UNSIGNED_SHORT, [0, 4], 2),
                multiDrawElementsBaseVertex: () =>
                    gl.multiDrawElementsBaseVertex(gl.POINTS, [3, 2], gl.UNSIGNED_SHORT, [0, 4], 2, [1, 0]),
                drawArraysIndirect: () => gl.drawArraysIndirect(gl.POINTS, 0),
                multiDrawArraysIndirect: () => gl.multiDrawArraysIndirect(gl.POINTS, 0, 1, 0),
                drawElementsIndirect: () => gl.drawElementsIndirect(gl.POINTS, gl.UNSIGNED_SHORT, 16),
                multiDrawElementsIndirect: () => gl.multiDrawElementsIndirect(gl.POINTS, gl.UNSIGNED_SHORT, 16, 1, 0),
                ...(hasCountForms ? countForms : {}),
            };

            return {
                hasCountForms,
                outcomes: Object.fromEntries(
                    Object.entries(forms).map(([name, draw]) => [name, [errorFrom(draw), gl.getError()]]),
                ),
            };
        });

        for (const outcome of Object.values(outcomes)) {
            expect(outcome).toEqual([undefined, gl.NO_ERROR]);
        }

        expect(Object.keys(outcomes)).toHaveLength(hasCountForms ? 20 : 18);
    });

    it("omits the draws that take their vertex count from a transform feedback object", () => {
        const exported: Record<string, unknown> = gl;
        expect(exported.drawTransformFeedback).toBeUndefined();
        expect(exported.drawTransformFeedbackInstanced).toBeUndefined();
        expect(exported.drawTransformFeedbackStream).toBeUndefined();
        expect(exported.drawTransformFeedbackStreamInstanced).toBeUndefined();
    });

    it("validates draws in an OpenGL ES context with the default vertex array", async () => {
        const result = await inGlContext(() => {
            const buffer = gl.genBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, 3 * VERTEX_BYTES, null, gl.STATIC_DRAW);
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
            gl.enableVertexAttribArray(0);

            const exact = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 3);
            });

            const longer = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 4);
            });

            gl.disableVertexAttribArray(0);

            return { exact, longer };
        }, Gdk.GLAPI.GLES);

        expect(result.exact).toBeUndefined();
        expect(result.longer).toBeInstanceOf(RangeError);
    });
});

describe("arguments the tracker reads", () => {
    it("deletes the names a typed array holds, not those an iterator defined on it yields", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            const kept = attribute(1, 3);
            const deleted = attribute(0, 3);
            gl.disableVertexAttribArray(1);
            const names = new Uint32Array([deleted]);

            Object.defineProperty(names, Symbol.iterator, {
                value: function* () {
                    yield kept;
                },
            });

            gl.deleteBuffers(1, names);

            const lostBuffer = errorFrom(() => {
                gl.drawArrays(gl.POINTS, 0, 0);
            });

            gl.disableVertexAttribArray(0);

            const keptBinding = errorFrom(() => {
                gl.bindBuffer(gl.ARRAY_BUFFER, kept);
            });

            return { lostBuffer, keptBinding };
        });

        expect(result.lostBuffer).toBeInstanceOf(RangeError);
        expect(result.keptBinding).toBeUndefined();
    });

    it("keeps the indices in the view's memory, not in a buffer defined on the view", async () => {
        const thrown = await inGlContext(() => {
            vertexArray();
            attribute(0, 3);
            elements([0, 1, 2]);
            const indices = new Uint16Array([60_000, 60_000, 60_000]);
            Object.defineProperty(indices, "buffer", { value: new Uint16Array([0, 1, 2]).buffer });
            gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, 6, indices);

            const error = errorFrom(() => {
                gl.drawElements(gl.POINTS, 3, gl.UNSIGNED_SHORT, 0);
            });

            gl.disableVertexAttribArray(0);

            return error;
        });

        expect(thrown).toBeInstanceOf(RangeError);
    });

    it("refuses shared index data and copies shared array arguments", async () => {
        const result = await inGlContext(() => {
            vertexArray();
            const indexBuffer = elements([0, 1, 2]);
            const shared = new Uint16Array(new SharedArrayBuffer(6));

            const upload = errorFrom(() => {
                gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, 6, shared, gl.STATIC_DRAW);
            });

            const update = errorFrom(() => {
                gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, 6, shared);
            });

            gl.bindBuffer(gl.ARRAY_BUFFER, gl.genBuffer());

            const vertexData = errorFrom(() => {
                gl.bufferData(gl.ARRAY_BUFFER, 6, shared, gl.STATIC_DRAW);
            });

            const names = new Uint32Array(new SharedArrayBuffer(4));
            names[0] = indexBuffer;
            gl.deleteBuffers(1, names);

            return { upload, update, vertexData, isDeleted: !gl.isBuffer(indexBuffer), error: gl.getError() };
        });

        expect(result.upload).toBeInstanceOf(RangeError);
        expect(result.update).toBeInstanceOf(RangeError);
        expect(result.vertexData).toBeUndefined();
        expect(result.isDeleted).toBe(true);
        expect(result.error).toBe(gl.NO_ERROR);
    });
});

describe("context records", () => {
    const collect = (): void => {
        if (globalThis.gc === undefined) {
            throw new Error("Context record tests require --expose-gc");
        }

        globalThis.gc();
    };

    it("releases the record of each GL context GTK destroys", async () => {
        const rendered: number[] = [];

        const area = (round: number) => (
            <GtkGLArea
                key={round}
                vexpand
                onRender={() => {
                    gl.bindVertexArray(0);
                    rendered.push(round);

                    return true;
                }}
            />
        );

        const { rerender } = await render(area(0));

        await waitFor(() => {
            expect(rendered).toContain(0);
        });

        const before = trackedContexts();

        for (let round = 1; round <= 8; round++) {
            await rerender(area(round));

            await waitFor(() => {
                expect(rendered).toContain(round);
            });
        }

        await waitFor(
            () => {
                collect();
                expect(trackedContexts()).toBeLessThanOrEqual(before + 1);
            },
            { timeout: 10_000 },
        );
    });
});
