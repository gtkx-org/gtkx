import * as gl from "@gtkx/gl";
import { alloc, opaquePointerT, t } from "@gtkx/runtime/internal";
import { describe, expect, it } from "vitest";
import { errorFrom, inGlContext } from "./helpers/gl-context.js";

type Frame = { size: number; pixels: Uint8Array; error: number; status: number };

const FRAME_SIZE = 4;
const CHANNELS = 4;
const RED_PIXEL = [255, 0, 0, 255];
const GREEN_PIXEL = [0, 255, 0, 255];

const VERTEX_SOURCE = `#version 300 es
precision mediump float;
layout(location = 0) in vec3 aPos;
uniform float uScale;
void main() { gl_Position = vec4(aPos * uScale, 1.0); }`;

const FRAGMENT_SOURCE = `#version 300 es
precision mediump float;
out vec4 FragColor;
// Opaque green — 100 % coverage
void main() { FragColor = vec4(0.0, 1.0, 0.0, 1.0); }`;

const TRIANGLE = new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]);

const compileShader = (type: number, source: string): number => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, 1, [source], null);
    gl.compileShader(shader);

    return shader;
};

const linkProgram = (vertexSource: string, fragmentSource: string): number => {
    const vertex = compileShader(gl.VERTEX_SHADER, vertexSource);
    const fragment = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);

    return program;
};

const bindOffscreenFrame = (size: number): { framebuffer: number; renderbuffer: number; status: number } => {
    const framebuffer = gl.genFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const renderbuffer = gl.genRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, size, size);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, renderbuffer);
    gl.viewport(0, 0, size, size);

    return { framebuffer, renderbuffer, status: gl.checkFramebufferStatus(gl.FRAMEBUFFER) };
};

const releaseOffscreenFrame = (framebuffer: number, renderbuffer: number): void => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, 0);
    gl.deleteRenderbuffer(renderbuffer);
    gl.deleteFramebuffer(framebuffer);
};

const clearedFrame = (): Frame => {
    const frame = bindOffscreenFrame(FRAME_SIZE);
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const pixels = new Uint8Array(FRAME_SIZE * FRAME_SIZE * CHANNELS);
    gl.readPixels(0, 0, FRAME_SIZE, FRAME_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const error = gl.getError();
    releaseOffscreenFrame(frame.framebuffer, frame.renderbuffer);

    return { size: FRAME_SIZE, pixels, error, status: frame.status };
};

const drawnFrame = (): Frame => {
    const frame = bindOffscreenFrame(FRAME_SIZE);
    const program = linkProgram(VERTEX_SOURCE, FRAGMENT_SOURCE);
    gl.useProgram(program);
    gl.uniform1f(gl.getUniformLocation(program, "uScale"), 1);
    const vertexArray = gl.genVertexArray();
    gl.bindVertexArray(vertexArray);
    const buffer = gl.genBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, TRIANGLE.byteLength, TRIANGLE, gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const pixels = new Uint8Array(FRAME_SIZE * FRAME_SIZE * CHANNELS);
    gl.readPixels(0, 0, FRAME_SIZE, FRAME_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const error = gl.getError();
    const status = gl.getProgramiv(program, gl.LINK_STATUS);
    gl.useProgram(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, 0);
    gl.bindVertexArray(0);
    gl.deleteBuffer(buffer);
    gl.deleteVertexArray(vertexArray);
    gl.deleteProgram(program);
    releaseOffscreenFrame(frame.framebuffer, frame.renderbuffer);

    return { size: FRAME_SIZE, pixels, error, status };
};

const rejectedShader = (): number => {
    const shader = compileShader(gl.FRAGMENT_SHADER, "this is not a shader");
    const status = gl.getShaderiv(shader, gl.COMPILE_STATUS);
    gl.deleteShader(shader);

    return status;
};

describe("a GL area rendered from React", () => {
    it("clears an offscreen frame through the bindings and reads the pixels back", async () => {
        const frame = await inGlContext(clearedFrame);
        expect(frame.status).toBe(gl.FRAMEBUFFER_COMPLETE);
        expect(frame.error).toBe(gl.NO_ERROR);
        expect([...frame.pixels.slice(0, CHANNELS)]).toEqual(RED_PIXEL);
    });

    it("links a program, feeds it a uniform and a vertex buffer, and draws into that frame", async () => {
        const frame = await inGlContext(drawnFrame);
        expect(frame.status).toBe(gl.TRUE);
        expect(frame.error).toBe(gl.NO_ERROR);
        expect([...frame.pixels.slice(0, CHANNELS)]).toEqual(GREEN_PIXEL);
    });

    it("reports a shader the driver refuses to compile", async () => {
        const status = await inGlContext(rejectedShader);
        expect(status).toBe(gl.FALSE);
    });

    it("passes the required full-width timeout to a server-side sync wait", async () => {
        const result = await inGlContext(() => {
            const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            gl.waitSync(sync, 0, gl.TIMEOUT_IGNORED);
            gl.deleteSync(sync);
            const query = gl.genQuery();
            gl.queryCounter(query, gl.TIMESTAMP);
            gl.finish();
            const timestamp = gl.getQueryObjectui64v(query, gl.QUERY_RESULT);
            const signedTimestamp = gl.getQueryObjecti64v(query, gl.QUERY_RESULT);
            gl.deleteQuery(query);

            return { error: gl.getError(), timestamp, signedTimestamp };
        });

        expect(result.error).toBe(gl.NO_ERROR);
        expect(typeof result.timestamp).toBe("bigint");
        expect(result.timestamp).toBeGreaterThan(0n);
        expect(result.signedTimestamp).toBe(result.timestamp);
    });

    it("takes only a sync object where one is expected", async () => {
        const outcomes = await inGlContext(() => {
            const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            const memory = alloc(16);
            let refused = false;

            try {
                gl.isSync(memory);
            } catch {
                refused = true;
            }

            const isSync = gl.isSync(sync);
            gl.deleteSync(sync);

            return { refused, isSync };
        });

        expect(outcomes).toEqual({ refused: true, isSync: true });
    });

    it("labels and waits on a sync object and keeps it apart from handles of other types", async () => {
        const outcomes = await inGlContext(() => {
            const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            gl.objectPtrLabel(sync, -1, "frame fence");
            const [, label] = gl.getObjectPtrLabel(sync, 32);
            const status = gl.clientWaitSync(sync, gl.SYNC_FLUSH_COMMANDS_BIT, 1_000_000_000n);
            const isOtherName = t.bind(gl.LIB, "glIsSync", [opaquePointerT("GLsyncOther")], t.uint8);
            const otherName = errorFrom(() => isOtherName(sync));
            const unlabeled = errorFrom(() => {
                gl.objectPtrLabel(alloc(16), -1, "not a fence");
            });
            gl.deleteSync(sync);

            return { label, status, otherName, unlabeled, error: gl.getError() };
        });

        expect(outcomes.label).toBe("frame fence");
        expect([gl.ALREADY_SIGNALED, gl.CONDITION_SATISFIED]).toContain(outcomes.status);
        expect(outcomes.otherName).toBeInstanceOf(Error);
        expect(outcomes.unlabeled).toBeInstanceOf(Error);
        expect(outcomes.error).toBe(gl.NO_ERROR);
    });

    it("omits unsupported driver debug entrypoints", () => {
        expect(gl).not.toHaveProperty("debugMessageCallback");
        expect(gl).not.toHaveProperty("getDebugMessageLog");
    });
});
