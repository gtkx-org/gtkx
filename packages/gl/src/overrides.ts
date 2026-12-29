import { t } from "@gtkx/runtime/internal";
import type {
    BufferTargetARB,
    DebugSeverity,
    DebugSource,
    DebugType,
    GLenum,
    GLint,
    GLintptr,
    GLsizeiptr,
    GLuint,
} from "./generated/types.js";
import { readBufferSubData, readInteger, requireBytes, requireCurrentContext } from "./checks.js";
import { getProgramiv, getProgramPipelineiv, getShaderiv } from "./generated/commands.js";
import { DEBUG_LOGGED_MESSAGES, INFO_LOG_LENGTH, MAX_DEBUG_MESSAGE_LENGTH } from "./generated/enums.js";
import { LIB } from "./generated/lib.js";

/** A message read from the debug message log of the current context. */
type DebugMessage = {
    /** The part of the system that generated the message, such as `DEBUG_SOURCE_API`. */
    source: DebugSource;
    /** The kind of event the message reports, such as `DEBUG_TYPE_ERROR`. */
    type: DebugType;
    /** The identifier its source gave the message. */
    id: GLuint;
    /** The importance of the message, such as `DEBUG_SEVERITY_HIGH`. */
    severity: DebugSeverity;
    /** The text of the message. */
    message: string;
};

type LengthQuery = (id: GLuint, pname: GLenum) => GLint;

const glGetDebugMessageLog = /* @__PURE__ */ t.fn(LIB, "glGetDebugMessageLog", () => ({
    args: [
        { type: t.uint32 },
        { type: t.int32 },
        { type: t.buffer },
        { type: t.buffer },
        { type: t.buffer },
        { type: t.buffer },
        { type: t.buffer },
        { type: t.buffer },
    ],
    returns: t.uint32,
}));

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

/**
 * Removes every message from the debug message log of the current context and returns them, oldest first.
 *
 * The context logs messages while `DEBUG_OUTPUT` is enabled. A context without `KHR_debug`, which OpenGL 4.3 and
 * OpenGL ES 3.2 include, records `INVALID_ENUM` for `getError()` and returns no messages.
 * @returns The logged messages.
 * @throws {RangeError} When no GdkGLContext is current.
 */
function getDebugMessageLog(): DebugMessage[] {
    requireCurrentContext("getDebugMessageLog");
    const count = readInteger(DEBUG_LOGGED_MESSAGES);

    if (count <= 0) {
        return [];
    }

    const sources = new Uint32Array(count);
    const types = new Uint32Array(count);
    const ids = new Uint32Array(count);
    const severities = new Uint32Array(count);
    const lengths = new Int32Array(count);
    const log = new Uint8Array(count * readInteger(MAX_DEBUG_MESSAGE_LENGTH));

    const fetched = glGetDebugMessageLog(
        count,
        log.byteLength,
        sources,
        types,
        ids,
        severities,
        lengths,
        log,
    ) as number;

    const decoder = new TextDecoder();
    let offset = 0;

    return Array.from({ length: fetched }, (_, index) => {
        const length = lengths[index] ?? 0;
        const message = decoder.decode(log.subarray(offset, offset + length - 1));
        offset += length;

        return {
            source: sources[index] ?? 0,
            type: types[index] ?? 0,
            id: ids[index] ?? 0,
            severity: severities[index] ?? 0,
            message,
        };
    });
}

export {
    getIndexedParameter,
    getParameter,
    type IndexedParameterValue,
    type IndexedParameterValues,
    type ParameterValue,
    type ParameterValues,
} from "./parameters.js";
export {
    getShaderInfoLog,
    getProgramInfoLog,
    getProgramPipelineInfoLog,
    getBufferSubData,
    getDebugMessageLog,
    type DebugMessage,
};
