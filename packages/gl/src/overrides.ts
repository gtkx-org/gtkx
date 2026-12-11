import { t } from "@gtkx/runtime/internal";
import type { BufferTargetARB, GLenum, GLint, GLintptr, GLsizeiptr, GLuint } from "./generated/types.js";
import { readBufferSubData, requireBytes } from "./checks.js";
import { getProgramiv, getProgramPipelineiv, getShaderiv } from "./generated/commands.js";
import { INFO_LOG_LENGTH } from "./generated/enums.js";
import { LIB } from "./generated/lib.js";

type LengthQuery = (id: GLuint, pname: GLenum) => GLint;

const readInfoLog = (symbol: string, id: GLuint, query: LengthQuery): string => {
    const length = query(id, INFO_LOG_LENGTH);

    if (length <= 0) {
        return "";
    }

    const written = { value: 0 };
    const log = { value: "" };

    t.bind(LIB, symbol, [t.uint32, t.int32, t.ref(t.int32), t.ref(t.string("borrowed", length))], t.void)(
        id,
        length,
        written,
        log,
    );

    return log.value;
};

/**
 * Reads the info log for a shader object, containing compilation diagnostics.
 * @param shader The name of the shader object to query.
 * @returns The shader info log, or an empty string when none is available.
 */
function getShaderInfoLog(shader: GLuint): string {
    return readInfoLog("glGetShaderInfoLog", shader, getShaderiv);
}

/**
 * Reads the info log for a program object, containing linking diagnostics.
 * @param program The name of the program object to query.
 * @returns The program info log, or an empty string when none is available.
 */
function getProgramInfoLog(program: GLuint): string {
    return readInfoLog("glGetProgramInfoLog", program, getProgramiv);
}

/**
 * Reads the info log for a program pipeline object, containing validation diagnostics.
 * @param pipeline The name of the program pipeline object to query.
 * @returns The pipeline info log, or an empty string when none is available.
 */
function getProgramPipelineInfoLog(pipeline: GLuint): string {
    return readInfoLog("glGetProgramPipelineInfoLog", pipeline, getProgramPipelineiv);
}

/**
 * Copies `size` bytes of the buffer object bound to `target`, starting at byte `offset`, into `data`.
 *
 * OpenGL contexts read with `glGetBufferSubData`; OpenGL ES 3.0 and later contexts map the range for reading
 * with `glMapBufferRange` and copy it. A range the context rejects leaves `data` unchanged and records its
 * error for `getError()`, and a `size` of zero reads nothing.
 * @param target The binding point of the buffer to read.
 * @param offset The byte offset into the buffer where the read starts.
 * @param size The number of bytes to read.
 * @param data The view that receives the bytes, starting at its first byte.
 * @throws {RangeError} When `data` holds fewer than `size` bytes, `offset` or `size` is negative, no GdkGLContext
 * is current, or the current context is OpenGL ES 2.0.
 */
function getBufferSubData(target: BufferTargetARB, offset: GLintptr, size: GLsizeiptr, data: ArrayBufferView): void {
    requireBytes("data", data, size);
    readBufferSubData(target, offset, size, data);
}

export { getShaderInfoLog, getProgramInfoLog, getProgramPipelineInfoLog, getBufferSubData };
