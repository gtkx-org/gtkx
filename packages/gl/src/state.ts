import { t } from "@gtkx/runtime/internal";
import { types } from "node:util";
import {
    ARRAY_BUFFER,
    ARRAY_BUFFER_BINDING,
    ATOMIC_COUNTER_BUFFER,
    ATOMIC_COUNTER_BUFFER_BINDING,
    BGRA,
    BUFFER_IMMUTABLE_STORAGE,
    BUFFER_SIZE,
    BUFFER_UPDATE_BARRIER_BIT,
    BYTE,
    CONTEXT_CORE_PROFILE_BIT,
    CONTEXT_PROFILE_MASK,
    COPY_READ_BUFFER,
    COPY_READ_BUFFER_BINDING,
    COPY_WRITE_BUFFER,
    COPY_WRITE_BUFFER_BINDING,
    DISPATCH_INDIRECT_BUFFER,
    DISPATCH_INDIRECT_BUFFER_BINDING,
    DOUBLE,
    DRAW_INDIRECT_BUFFER,
    DRAW_INDIRECT_BUFFER_BINDING,
    DYNAMIC_COPY,
    DYNAMIC_DRAW,
    DYNAMIC_READ,
    DYNAMIC_STORAGE_BIT,
    ELEMENT_ARRAY_BUFFER,
    ELEMENT_ARRAY_BUFFER_BINDING,
    EXTENSIONS,
    FIXED,
    FLOAT,
    HALF_FLOAT,
    INT,
    INT_2_10_10_10_REV,
    MAP_READ_BIT,
    MAX_VERTEX_ATTRIB_BINDINGS,
    MAX_VERTEX_ATTRIB_RELATIVE_OFFSET,
    MAX_VERTEX_ATTRIB_STRIDE,
    MAX_VERTEX_ATTRIBS,
    NUM_EXTENSIONS,
    PARAMETER_BUFFER,
    PARAMETER_BUFFER_BINDING,
    PATCHES,
    PIXEL_PACK_BUFFER,
    PIXEL_PACK_BUFFER_BINDING,
    PIXEL_UNPACK_BUFFER,
    PIXEL_UNPACK_BUFFER_BINDING,
    PRIMITIVE_RESTART,
    PRIMITIVE_RESTART_FIXED_INDEX,
    PRIMITIVE_RESTART_FOR_PATCHES_SUPPORTED,
    PRIMITIVE_RESTART_INDEX,
    QUERY_BUFFER,
    QUERY_BUFFER_BINDING,
    SHADER_STORAGE_BUFFER,
    SHADER_STORAGE_BUFFER_BINDING,
    SHORT,
    STATIC_COPY,
    STATIC_DRAW,
    STATIC_READ,
    STREAM_COPY,
    STREAM_DRAW,
    STREAM_READ,
    TEXTURE_BUFFER,
    TEXTURE_BUFFER_BINDING,
    TRANSFORM_FEEDBACK_BUFFER,
    TRANSFORM_FEEDBACK_BUFFER_BINDING,
    UNIFORM_BUFFER,
    UNIFORM_BUFFER_BINDING,
    UNSIGNED_BYTE,
    UNSIGNED_INT,
    UNSIGNED_INT_10F_11F_11F_REV,
    UNSIGNED_INT_2_10_10_10_REV,
    UNSIGNED_SHORT,
    VERSION,
    VERTEX_ARRAY_BINDING,
} from "./generated/enums.js";
import { LIB } from "./generated/lib.js";

type BufferKind = "undefined" | "element" | "other";

type IndexRange = {
    min: number;
    max: number;
};

type BufferState = {
    readonly name: number;
    exists: boolean;
    isDeleted: boolean;
    size: number;
    kind: BufferKind;
    shadow: Uint8Array | null;
    isImmutable: boolean;
    isDynamic: boolean;
    ranges: Map<string, IndexRange>;
};

type ShareGroup = {
    buffers: Map<number, BufferState>;
    sizeEpoch: number;
};

type Binding = {
    buffer: BufferState | null;
    offset: number;
    stride: number;
    divisor: number;
};

type Attribute = {
    isEnabled: boolean;
    bytes: number;
    relativeOffset: number;
    binding: number;
};

type FetchLimits = {
    epoch: number;
    hasVertexArrays: boolean;
    vertices: number;
    instanced: { available: number; divisor: number }[];
};

type VertexArray = {
    readonly name: number;
    exists: boolean;
    attributes: Attribute[];
    bindings: Binding[];
    element: BufferState | null;
    limits: FetchLimits | null;
};

type TargetBinding = BufferState | null | "unknown";

type ContextState = {
    group: ShareGroup;
    api: "gl" | "gles";
    version: number;
    isCore: boolean;
    hasFixedRestart: boolean;
    maxAttributes: number;
    maxBindings: number;
    maxStride: number;
    maxRelativeOffset: number;
    arrays: Map<number, VertexArray>;
    current: VertexArray;
    targets: Map<number, TargetBinding>;
};

type BufferStore = {
    size: number;
    data: ArrayBufferView | null;
    isImmutable: boolean;
    isDynamic: boolean;
};

type AttributeClass = "float" | "integer" | "long";
type Requirement = { gl: number; gles?: number };
type Commit = () => void;
type Register = () => (names: ArrayLike<number>) => void;
type ViewMemory = { buffer: ArrayBufferLike; byteOffset: number; byteLength: number };
type NativeCall = ReturnType<typeof t.bind>;

type ObjectCalls = {
    currentContext: NativeCall;
    contextDisplay: NativeCall;
    getQdata: NativeCall;
    setQdataFull: NativeCall;
    quark: number;
};

const { isSharedArrayBuffer, isTypedArray } = types;
const { apply } = Reflect;
const typedArrayPrototype = Reflect.getPrototypeOf(Uint8Array.prototype);
const GTK = "libgtk-4.so.1";
const GOBJECT = "libgobject-2.0.so.0";
const GLIB = "libglib-2.0.so.0";
const ARRAYS_COMMAND_BYTES = 16;
const ELEMENTS_COMMAND_BYTES = 20;
const MAX_INDEX_RANGES = 256;

const TARGET_BINDINGS: Map<number, number> = new Map([
    [ARRAY_BUFFER, ARRAY_BUFFER_BINDING],
    [ELEMENT_ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER_BINDING],
    [COPY_READ_BUFFER, COPY_READ_BUFFER_BINDING],
    [COPY_WRITE_BUFFER, COPY_WRITE_BUFFER_BINDING],
    [PIXEL_PACK_BUFFER, PIXEL_PACK_BUFFER_BINDING],
    [PIXEL_UNPACK_BUFFER, PIXEL_UNPACK_BUFFER_BINDING],
    [UNIFORM_BUFFER, UNIFORM_BUFFER_BINDING],
    [TRANSFORM_FEEDBACK_BUFFER, TRANSFORM_FEEDBACK_BUFFER_BINDING],
    [TEXTURE_BUFFER, TEXTURE_BUFFER_BINDING],
    [DRAW_INDIRECT_BUFFER, DRAW_INDIRECT_BUFFER_BINDING],
    [DISPATCH_INDIRECT_BUFFER, DISPATCH_INDIRECT_BUFFER_BINDING],
    [ATOMIC_COUNTER_BUFFER, ATOMIC_COUNTER_BUFFER_BINDING],
    [SHADER_STORAGE_BUFFER, SHADER_STORAGE_BUFFER_BINDING],
    [QUERY_BUFFER, QUERY_BUFFER_BINDING],
    [PARAMETER_BUFFER, PARAMETER_BUFFER_BINDING],
]);

const QUERY_BUFFER_REQUIREMENT: Requirement = { gl: 44 };

const TARGET_REQUIREMENTS: Map<number, Requirement> = new Map([
    [PIXEL_PACK_BUFFER, { gl: 21, gles: 30 }],
    [PIXEL_UNPACK_BUFFER, { gl: 21, gles: 30 }],
    [TEXTURE_BUFFER, { gl: 31, gles: 32 }],
    [DRAW_INDIRECT_BUFFER, { gl: 40, gles: 31 }],
    [ATOMIC_COUNTER_BUFFER, { gl: 42, gles: 31 }],
    [DISPATCH_INDIRECT_BUFFER, { gl: 43, gles: 31 }],
    [SHADER_STORAGE_BUFFER, { gl: 43, gles: 31 }],
    [QUERY_BUFFER, QUERY_BUFFER_REQUIREMENT],
    [PARAMETER_BUFFER, { gl: 46 }],
]);

const INDEXED_TARGETS: Set<number> = new Set([
    UNIFORM_BUFFER,
    TRANSFORM_FEEDBACK_BUFFER,
    ATOMIC_COUNTER_BUFFER,
    SHADER_STORAGE_BUFFER,
]);

const USAGES: Set<number> = new Set([
    STREAM_DRAW,
    STREAM_READ,
    STREAM_COPY,
    STATIC_DRAW,
    STATIC_READ,
    STATIC_COPY,
    DYNAMIC_DRAW,
    DYNAMIC_READ,
    DYNAMIC_COPY,
]);

const INDEX_BYTES: Map<number, number> = new Map([
    [UNSIGNED_BYTE, 1],
    [UNSIGNED_SHORT, 2],
    [UNSIGNED_INT, 4],
]);

const INTEGER_COMPONENT_BYTES: Map<number, number> = new Map([
    [BYTE, 1],
    [UNSIGNED_BYTE, 1],
    [SHORT, 2],
    [UNSIGNED_SHORT, 2],
    [INT, 4],
    [UNSIGNED_INT, 4],
]);

const FLOAT_COMPONENT_BYTES: Map<number, number> = new Map([...INTEGER_COMPONENT_BYTES, [HALF_FLOAT, 2], [FLOAT, 4]]);
const PACKED_TYPES: Set<number> = new Set([INT_2_10_10_10_REV, UNSIGNED_INT_2_10_10_10_REV]);
const cell = new Int32Array(1);
const int64Cell = new BigInt64Array(1);
let objectCalls: ObjectCalls | undefined;
const contexts: Map<bigint, ContextState> = new Map();
const groups: Map<bigint, ShareGroup> = new Map();
let lastId = 0n;
const ATTRIB_BINDING: Requirement = { gl: 43, gles: 31 };
const FIXED_RESTART: Requirement = { gl: 43, gles: 30 };
const PATCH_RESTART_QUERY: Requirement = { gl: 44, gles: 32 };

const getterFor = <T>(prototype: object | null, key: string): (() => T) => {
    const descriptor: { get?: () => T } | undefined = Object.getOwnPropertyDescriptor(prototype, key);

    if (descriptor?.get === undefined) {
        throw new TypeError(`The JavaScript engine has no ${key} getter`);
    }

    return descriptor.get;
};

const typedArrayLength = getterFor<number>(typedArrayPrototype, "length");
const typedArrayBuffer = getterFor<ArrayBufferLike>(typedArrayPrototype, "buffer");
const typedArrayByteOffset = getterFor<number>(typedArrayPrototype, "byteOffset");
const typedArrayByteLength = getterFor<number>(typedArrayPrototype, "byteLength");
const dataViewBuffer = getterFor<ArrayBufferLike>(DataView.prototype, "buffer");
const dataViewByteOffset = getterFor<number>(DataView.prototype, "byteOffset");
const dataViewByteLength = getterFor<number>(DataView.prototype, "byteLength");

const glGetIntegerv = /* @__PURE__ */ t.fn(LIB, "glGetIntegerv", () => ({
    args: [{ type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetInteger64v = /* @__PURE__ */ t.fn(LIB, "glGetInteger64v", () => ({
    args: [{ type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetString = /* @__PURE__ */ t.fn(LIB, "glGetString", () => ({
    args: [{ type: t.uint32 }],
    returns: t.string("borrowed"),
}));

const glGetStringi = /* @__PURE__ */ t.fn(LIB, "glGetStringi", () => ({
    args: [{ type: t.uint32 }, { type: t.uint32 }],
    returns: t.string("borrowed"),
}));

const glIsEnabled = /* @__PURE__ */ t.fn(LIB, "glIsEnabled", () => ({ args: [{ type: t.uint32 }], returns: t.uint8 }));

const glGetBufferParameteriv = /* @__PURE__ */ t.fn(LIB, "glGetBufferParameteriv", () => ({
    args: [{ type: t.uint32 }, { type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetNamedBufferParameteriv = /* @__PURE__ */ t.fn(LIB, "glGetNamedBufferParameteriv", () => ({
    args: [{ type: t.uint32 }, { type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetBufferSubData = /* @__PURE__ */ t.fn(LIB, "glGetBufferSubData", () => ({
    args: [{ type: t.uint32 }, { type: t.int64 }, { type: t.int64 }, { type: t.buffer }],
    returns: t.void,
}));

const glBufferSubData = /* @__PURE__ */ t.fn(LIB, "glBufferSubData", () => ({
    args: [{ type: t.uint32 }, { type: t.int64 }, { type: t.int64 }, { type: t.buffer }],
    returns: t.void,
}));

const glNamedBufferSubData = /* @__PURE__ */ t.fn(LIB, "glNamedBufferSubData", () => ({
    args: [{ type: t.uint32 }, { type: t.int64 }, { type: t.int64 }, { type: t.buffer }],
    returns: t.void,
}));

const glMemoryBarrier = /* @__PURE__ */ t.fn(LIB, "glMemoryBarrier", () => ({
    args: [{ type: t.uint32 }],
    returns: t.void,
}));

const glMapBufferRange = /* @__PURE__ */ t.fn(LIB, "glMapBufferRange", () => ({
    args: [{ type: t.uint32 }, { type: t.int64 }, { type: t.int64 }, { type: t.uint32 }],
    returns: t.sizedArray(t.uint8, 2, "borrowed", { isBytes: true }),
}));

const glUnmapBuffer = /* @__PURE__ */ t.fn(LIB, "glUnmapBuffer", () => ({
    args: [{ type: t.uint32 }],
    returns: t.uint8,
}));

const refuse = (message: string): never => {
    throw new RangeError(message);
};

const viewMemory = (view: ArrayBufferView): ViewMemory =>
    isTypedArray(view)
        ? {
              buffer: apply(typedArrayBuffer, view, []),
              byteOffset: apply(typedArrayByteOffset, view, []),
              byteLength: apply(typedArrayByteLength, view, []),
          }
        : {
              buffer: apply(dataViewBuffer, view, []),
              byteOffset: apply(dataViewByteOffset, view, []),
              byteLength: apply(dataViewByteLength, view, []),
          };

const elementCount = (values: ArrayLike<unknown>): number =>
    isTypedArray(values) ? apply(typedArrayLength, values, []) : values.length;

const isSharedView = (view: ArrayBufferView): boolean => isSharedArrayBuffer(viewMemory(view).buffer);

const leadingNames = (names: ArrayLike<number>, count: number): number[] =>
    Array.from({ length: count }, (_, index) => names[index] ?? 0);

const readInteger = (pname: number): number => {
    cell[0] = 0;
    glGetIntegerv(pname, cell);

    return cell[0] ?? 0;
};

const readBinding = (pname: number): number => {
    cell[0] = -1;
    glGetIntegerv(pname, cell);

    return cell[0] ?? -1;
};

const readInt64 = (pname: number): bigint => {
    int64Cell[0] = 0n;
    glGetInteger64v(pname, int64Cell);

    return int64Cell[0] ?? 0n;
};

const readUnsigned = (pname: number): number => Number(readInt64(pname)) >>> 0;
const versionString = (): string => glGetString(VERSION) as string;

const hasExtension = (name: string): boolean =>
    Array.from({ length: readInteger(NUM_EXTENSIONS) }, (_, index) => glGetStringi(EXTENSIONS, index)).includes(name);

const objects = (): ObjectCalls =>
    (objectCalls ??= {
        currentContext: t.bind(GTK, "gdk_gl_context_get_current", [], t.object("borrowed")),
        contextDisplay: t.bind(GTK, "gdk_gl_context_get_display", [t.object("borrowed")], t.object("borrowed")),
        getQdata: t.bind(GOBJECT, "g_object_get_qdata", [t.object("borrowed"), t.uint32], t.biguint64),
        setQdataFull: t.bind(
            GOBJECT,
            "g_object_set_qdata_full",
            [t.object("borrowed"), t.uint32, t.biguint64, t.callback([t.biguint64], t.void, { scope: "async" })],
            t.void,
        ),
        quark: t.bind(GLIB, "g_quark_from_string", [t.string("borrowed")], t.uint32)("gtkx-gl-state") as number,
    });

const objectId = (object: unknown, records: Map<bigint, unknown>): bigint => {
    const { getQdata, setQdataFull, quark } = objects();
    const known = getQdata(object, quark) as bigint;

    if (known !== 0n) {
        return known;
    }

    lastId += 1n;

    setQdataFull(object, quark, lastId, (id: bigint) => {
        records.delete(id);
    });

    return lastId;
};

const trackedContexts = (): number => contexts.size;

const newBuffer = (name: number, exists: boolean): BufferState => ({
    name,
    exists,
    isDeleted: false,
    size: 0,
    kind: "undefined",
    shadow: new Uint8Array(0),
    isImmutable: false,
    isDynamic: true,
    ranges: new Map(),
});

const newVertexArray = (name: number, exists: boolean, attributes: number, bindings: number): VertexArray => ({
    name,
    exists,
    attributes: Array.from({ length: attributes }, (_, index) => ({
        isEnabled: false,
        bytes: 16,
        relativeOffset: 0,
        binding: index,
    })),
    bindings: Array.from({ length: bindings }, () => ({ buffer: null, offset: 0, stride: 16, divisor: 0 })),
    element: null,
    limits: null,
});

const shareGroup = (context: unknown): ShareGroup => {
    const id = objectId(objects().contextDisplay(context), groups);
    const known = groups.get(id);

    if (known !== undefined) {
        return known;
    }

    const group: ShareGroup = { buffers: new Map(), sizeEpoch: 0 };
    groups.set(id, group);

    return group;
};

const parseVersion = (text: string): { api: "gl" | "gles"; version: number } => {
    const match = /(\d+)\.(\d+)/.exec(text);
    const version = Number(match?.[1] ?? 0) * 10 + Number(match?.[2] ?? 0);

    return { api: text.startsWith("OpenGL ES") ? "gles" : "gl", version };
};

const supports = (state: { api: "gl" | "gles"; version: number }, requirement: Requirement): boolean =>
    state.api === "gl" ? state.version >= requirement.gl : state.version >= (requirement.gles ?? Infinity);

const createState = (context: unknown, id: bigint): ContextState => {
    const { api, version } = parseVersion(versionString());
    const hasBindings = supports({ api, version }, { gl: 43, gles: 31 });
    const hasStride = supports({ api, version }, { gl: 44, gles: 31 });
    const maxAttributes = readInteger(MAX_VERTEX_ATTRIBS);
    const maxBindings = hasBindings ? readInteger(MAX_VERTEX_ATTRIB_BINDINGS) : maxAttributes;
    const current = newVertexArray(0, true, maxAttributes, maxBindings);

    const state: ContextState = {
        group: shareGroup(context),
        api,
        version,
        isCore: api === "gl" && version >= 32 && (readInteger(CONTEXT_PROFILE_MASK) & CONTEXT_CORE_PROFILE_BIT) !== 0,
        hasFixedRestart:
            supports({ api, version }, FIXED_RESTART) || (api === "gl" && hasExtension("GL_ARB_ES3_compatibility")),
        maxAttributes,
        maxBindings,
        maxStride: hasStride ? readInteger(MAX_VERTEX_ATTRIB_STRIDE) : 2 ** 31 - 1,
        maxRelativeOffset: hasBindings ? readInteger(MAX_VERTEX_ATTRIB_RELATIVE_OFFSET) : 0,
        arrays: new Map([[0, current]]),
        current,
        targets: new Map(),
    };

    contexts.set(id, state);

    return state;
};

const requireCurrentContext = (command: string): void => {
    if (objects().currentContext() === null) {
        refuse(`${command} needs a current GdkGLContext`);
    }
};

const currentState = (): ContextState => {
    const context = objects().currentContext();

    if (context === null) {
        return refuse("Draws and vertex or buffer state changes need a current GdkGLContext");
    }

    const id = objectId(context, contexts);

    return contexts.get(id) ?? createState(context, id);
};

const requireNoQueryBuffer = (): void => {
    requireCurrentContext("Reading query results");

    if (supports(currentState(), QUERY_BUFFER_REQUIREMENT) && readBinding(QUERY_BUFFER_BINDING) !== 0) {
        refuse("Query results read into JavaScript need no buffer bound to QUERY_BUFFER");
    }
};

const requireSupport = (state: ContextState, requirement: Requirement, command: string): void => {
    if (!supports(state, requirement)) {
        refuse(`${command} is not available in this ${state.api === "gl" ? "OpenGL" : "OpenGL ES"} context`);
    }
};

const liveBuffer = (state: ContextState, name: number): BufferState | null => {
    if (name === 0) {
        return null;
    }

    return state.group.buffers.get(name) ?? refuse(`Buffer ${String(name)} was not created through these bindings`);
};

const requireUsable = (buffer: BufferState | null, what: string): BufferState => {
    if (buffer === null) {
        return refuse(`${what} has no buffer`);
    }

    if (buffer.isDeleted) {
        return refuse(`${what} uses buffer ${String(buffer.name)}, which has been deleted`);
    }

    return buffer;
};

const setKind = (buffer: BufferState, kind: "element" | "other"): void => {
    if (buffer.kind === "undefined") {
        buffer.kind = kind;
        buffer.shadow = kind === "element" ? buffer.shadow : null;
        buffer.ranges.clear();
    }
};

const requireKind = (buffer: BufferState | null, kind: "element" | "other"): void => {
    if (buffer !== null && buffer.kind !== "undefined" && buffer.kind !== kind) {
        refuse(
            kind === "element"
                ? `Buffer ${String(buffer.name)} holds other data and cannot hold indices`
                : `Buffer ${String(buffer.name)} holds indices and can only be bound to ELEMENT_ARRAY_BUFFER or a copy target`,
        );
    }
};

const isCopyTarget = (target: number): boolean => target === COPY_READ_BUFFER || target === COPY_WRITE_BUFFER;

const targetKind = (target: number): "element" | "other" | undefined => {
    if (target === ELEMENT_ARRAY_BUFFER) {
        return "element";
    }

    return isCopyTarget(target) ? undefined : "other";
};

const trackedTarget = (state: ContextState, target: number): TargetBinding =>
    target === ELEMENT_ARRAY_BUFFER ? state.current.element : (state.targets.get(target) ?? null);

const requireBoundArray = (state: ContextState): VertexArray => {
    if (readBinding(VERTEX_ARRAY_BINDING) !== state.current.name) {
        refuse("The bound vertex array was changed outside these bindings");
    }

    return state.current;
};

const boundBuffer = (state: ContextState, target: number): BufferState | null => {
    const pname = TARGET_BINDINGS.get(target) ?? refuse(`Unknown buffer target 0x${target.toString(16)}`);
    const tracked = trackedTarget(state, target);

    if (tracked === "unknown") {
        return refuse("The buffer bound to this target is not known; bind it with bindBuffer first");
    }

    if (target === ELEMENT_ARRAY_BUFFER) {
        requireBoundArray(state);
    }

    if (readBinding(pname) !== (tracked?.name ?? 0)) {
        refuse("The bound buffer was changed outside these bindings");
    }

    return tracked === null ? null : requireUsable(tracked, "The target");
};

const invalidateSizes = (state: ContextState): void => {
    state.group.sizeEpoch += 1;
};

const markChanged = (buffer: BufferState): void => {
    buffer.ranges.clear();
};

const refuseFormat = (): never => refuse("Unsupported vertex attribute format");

const vectorBytes = (size: number, componentBytes: number | undefined): number =>
    componentBytes !== undefined && size >= 1 && size <= 4 ? componentBytes * size : refuseFormat();

const floatComponentBytes = (state: ContextState, type: number): number | undefined => {
    if (type === FIXED && supports(state, { gl: 41, gles: 30 })) {
        return 4;
    }

    return type === DOUBLE && state.api === "gl" ? 8 : FLOAT_COMPONENT_BYTES.get(type);
};

const bgraAttributeBytes = (state: ContextState, type: number, normalized: boolean): number =>
    state.api === "gl" && normalized && (type === UNSIGNED_BYTE || PACKED_TYPES.has(type)) ? 4 : refuseFormat();

const floatAttributeBytes = (state: ContextState, size: number, type: number): number => {
    if (size < 1 || size > 4) {
        return refuse("Vertex attribute sizes are 1 to 4");
    }

    if (PACKED_TYPES.has(type)) {
        return size === 4 ? 4 : refuse("Packed vertex attribute types need a size of 4");
    }

    if (type === UNSIGNED_INT_10F_11F_11F_REV) {
        return size === 3 && supports(state, { gl: 44 }) ? 4 : refuseFormat();
    }

    const bytes = floatComponentBytes(state, type);

    return bytes === undefined ? refuse(`Unsupported vertex attribute type 0x${type.toString(16)}`) : bytes * size;
};

const attributeBytes = (
    state: ContextState,
    attributeClass: AttributeClass,
    { size, type, normalized }: { size: number; type: number; normalized: boolean },
): number => {
    switch (attributeClass) {
        case "long":
            return vectorBytes(size, type === DOUBLE ? 8 : undefined);
        case "integer":
            return vectorBytes(size, INTEGER_COMPONENT_BYTES.get(type));
        case "float":
            return size === BGRA ? bgraAttributeBytes(state, type, normalized) : floatAttributeBytes(state, size, type);
    }
};

const requireAttributeIndex = (state: ContextState, index: number): void => {
    if (!(index >= 0 && index < state.maxAttributes)) {
        refuse(`Vertex attribute ${String(index)} is past MAX_VERTEX_ATTRIBS`);
    }
};

const requireBindingIndex = (state: ContextState, index: number): void => {
    if (!(index >= 0 && index < state.maxBindings)) {
        refuse(`Vertex buffer binding ${String(index)} is past MAX_VERTEX_ATTRIB_BINDINGS`);
    }
};

const requireStride = (state: ContextState, stride: number): void => {
    if (!(stride >= 0 && stride <= state.maxStride)) {
        refuse(`Vertex stride ${String(stride)} is outside 0 to ${String(state.maxStride)}`);
    }
};

const requireOffset = (offset: number, what: string): void => {
    if (!(offset >= 0)) {
        refuse(`${what} must not be negative`);
    }
};

const requireArrayEdit = (state: ContextState): VertexArray => {
    const array = requireBoundArray(state);

    if (state.isCore && array.name === 0) {
        refuse("A core profile context needs a vertex array object bound to change vertex arrays");
    }

    return array;
};

const namedArray = (state: ContextState, name: number): VertexArray => {
    const array = state.arrays.get(name);

    if (array === undefined || name === 0 || !array.exists) {
        return refuse(`Vertex array ${String(name)} was not created through these bindings`);
    }

    return array;
};

const edited = (array: VertexArray): void => {
    array.limits = null;
};

const bindingFor = (array: VertexArray, index: number): Binding =>
    array.bindings[index] ?? refuse(`Vertex buffer binding ${String(index)} is out of range`);

const attributeFor = (array: VertexArray, index: number): Attribute =>
    array.attributes[index] ?? refuse(`Vertex attribute ${String(index)} is out of range`);

const availableElements = (size: number, offset: number, bytes: number, stride: number): number => {
    if (size < offset + bytes) {
        return 0;
    }

    return stride === 0 ? Infinity : Math.floor((size - offset - bytes) / stride) + 1;
};

const fetchLimits = (state: ContextState, array: VertexArray): FetchLimits => {
    const epoch = state.group.sizeEpoch;

    if (array.limits !== null && array.limits.epoch === epoch) {
        return array.limits;
    }

    const limits: FetchLimits = { epoch, hasVertexArrays: false, vertices: Infinity, instanced: [] };

    for (const [index, attribute] of array.attributes.entries()) {
        if (!attribute.isEnabled) {
            continue;
        }

        const binding = bindingFor(array, attribute.binding);
        const buffer = requireUsable(binding.buffer, `Enabled vertex attribute ${String(index)}`);

        const available = availableElements(
            buffer.size,
            binding.offset + attribute.relativeOffset,
            attribute.bytes,
            binding.stride,
        );

        if (binding.divisor === 0) {
            limits.hasVertexArrays = true;
            limits.vertices = Math.min(limits.vertices, available);
        } else {
            limits.instanced.push({ available, divisor: binding.divisor });
        }
    }

    array.limits = limits;

    return limits;
};

const requireCount = (value: number, what: string): void => {
    if (!(value >= 0)) {
        refuse(`${what} must not be negative`);
    }
};

const requireInstances = (limits: FetchLimits, instanceCount: number, baseInstance: number): void => {
    for (const { available, divisor } of limits.instanced) {
        if (Math.floor((instanceCount - 1) / divisor) + baseInstance >= available) {
            refuse("The draw reads instances past the end of an instanced vertex attribute's buffer");
        }
    }
};

const requireVertices = (limits: FetchLimits, low: number, high: number): void => {
    if (limits.hasVertexArrays && (low < 0 || high >= limits.vertices)) {
        refuse("The draw reads vertices past the end of an enabled vertex attribute's buffer");
    }
};

const drawState = (): { state: ContextState; array: VertexArray; limits: FetchLimits } => {
    const state = currentState();
    const array = requireBoundArray(state);

    return { state, array, limits: fetchLimits(state, array) };
};

const checkArrays = (
    limits: FetchLimits,
    first: number,
    count: number,
    instanceCount: number,
    baseInstance: number,
): void => {
    requireCount(first, "first");
    requireCount(count, "count");
    requireCount(instanceCount, "instancecount");

    if (count > 0 && instanceCount > 0) {
        requireVertices(limits, first, first + count - 1);
        requireInstances(limits, instanceCount, baseInstance);
    }
};

const scanIndices = (values: ArrayLike<number>, restart: number | null): IndexRange => {
    let min = Infinity;
    let max = -Infinity;

    for (let index = 0; index < values.length; index++) {
        const value = values[index] ?? 0;

        if (value !== restart) {
            min = Math.min(min, value);
            max = Math.max(max, value);
        }
    }

    return { min, max };
};

const indexView = (shadow: Uint8Array, type: number, offset: number, count: number): ArrayLike<number> => {
    if (type === UNSIGNED_INT) {
        return new Uint32Array(shadow.buffer, shadow.byteOffset + offset, count);
    }

    return type === UNSIGNED_SHORT
        ? new Uint16Array(shadow.buffer, shadow.byteOffset + offset, count)
        : shadow.subarray(offset, offset + count);
};

const indexRange = (
    buffer: BufferState,
    type: number,
    offset: number,
    count: number,
    restart: number | null,
): IndexRange => {
    const key = `${String(type)}:${String(offset)}:${String(count)}:${String(restart)}`;
    const known = buffer.ranges.get(key);

    if (known !== undefined) {
        return known;
    }

    const shadow = buffer.shadow ?? refuse(`Buffer ${String(buffer.name)} holds no index data`);
    const range = scanIndices(indexView(shadow, type, offset, count), restart);

    if (buffer.ranges.size >= MAX_INDEX_RANGES) {
        buffer.ranges.clear();
    }

    buffer.ranges.set(key, range);

    return range;
};

const restartsPatches = (state: ContextState): boolean =>
    supports(state, PATCH_RESTART_QUERY) && readInteger(PRIMITIVE_RESTART_FOR_PATCHES_SUPPORTED) !== 0;

const restartIndex = (state: ContextState, mode: number, bytes: number): number | null => {
    if (mode === PATCHES && !restartsPatches(state)) {
        return null;
    }

    if (state.hasFixedRestart && glIsEnabled(PRIMITIVE_RESTART_FIXED_INDEX) !== 0) {
        return 2 ** (8 * bytes) - 1;
    }

    return state.api === "gl" && glIsEnabled(PRIMITIVE_RESTART) !== 0 ? readUnsigned(PRIMITIVE_RESTART_INDEX) : null;
};

const checkIndices = (
    state: ContextState,
    array: VertexArray,
    limits: FetchLimits,
    draw: {
        mode: number;
        type: number;
        offset: number;
        count: number;
        instanceCount: number;
        baseVertex: number;
        baseInstance: number;
    },
): void => {
    requireCount(draw.count, "count");
    requireCount(draw.instanceCount, "instancecount");
    requireOffset(draw.offset, "The index offset");
    const bytes = INDEX_BYTES.get(draw.type) ?? refuse(`Unsupported index type 0x${draw.type.toString(16)}`);
    const element = requireUsable(array.element, "The element array binding");

    if (draw.offset % bytes !== 0) {
        refuse("The index offset must be a multiple of the index size");
    }

    if (draw.offset + draw.count * bytes > element.size) {
        refuse("The draw reads indices past the end of the element array buffer");
    }

    if (draw.count === 0 || draw.instanceCount === 0) {
        return;
    }

    if (limits.hasVertexArrays) {
        const fits = (restart: number | null): boolean => {
            const { min, max } = indexRange(element, draw.type, draw.offset, draw.count, restart);

            return min > max || (min + draw.baseVertex >= 0 && max + draw.baseVertex < limits.vertices);
        };

        if (!fits(null) && !fits(restartIndex(state, draw.mode, bytes))) {
            refuse("An index selects a vertex past the end of an enabled vertex attribute's buffer");
        }
    }

    requireInstances(limits, draw.instanceCount, draw.baseInstance);
};

const requireArraysDraw = (first: number, count: number, instanceCount: number, baseInstance: number): void => {
    const { limits } = drawState();
    checkArrays(limits, first, count, instanceCount, baseInstance);
};

const requireMultiArraysDraw = (first: ArrayLike<number>, count: ArrayLike<number>, drawCount: number): void => {
    const { limits } = drawState();
    requireCount(drawCount, "drawcount");

    for (let index = 0; index < drawCount; index++) {
        checkArrays(limits, first[index] ?? 0, count[index] ?? 0, 1, 0);
    }
};

const requireIndexedDraw = (
    mode: number,
    type: number,
    offset: number,
    count: number,
    instanceCount: number,
    baseVertex: number,
    baseInstance: number,
): void => {
    const { state, array, limits } = drawState();
    checkIndices(state, array, limits, { mode, type, offset, count, instanceCount, baseVertex, baseInstance });
};

const requireRangeIndexedDraw = (
    mode: number,
    start: number,
    end: number,
    type: number,
    offset: number,
    count: number,
    baseVertex: number,
): void => {
    const { state, array, limits } = drawState();

    if (!(start <= end)) {
        refuse("end must not be less than start");
    }

    if (count > 0) {
        requireVertices(limits, start + baseVertex, end + baseVertex);
    }

    checkIndices(state, array, limits, { mode, type, offset, count, instanceCount: 1, baseVertex, baseInstance: 0 });
};

const requireMultiIndexedDraw = (
    mode: number,
    type: number,
    offsets: ArrayLike<number>,
    count: ArrayLike<number>,
    drawCount: number,
    baseVertex: ArrayLike<number> | null,
): void => {
    const { state, array, limits } = drawState();
    requireCount(drawCount, "drawcount");

    for (let index = 0; index < drawCount; index++) {
        checkIndices(state, array, limits, {
            mode,
            type,
            offset: offsets[index] ?? 0,
            count: count[index] ?? 0,
            instanceCount: 1,
            baseVertex: baseVertex?.[index] ?? 0,
            baseInstance: 0,
        });
    }
};

const readCommands = (
    state: ContextState,
    target: number,
    offset: number,
    commands: number,
    stride: number,
    commandBytes: number,
): Uint32Array => {
    if (!(state.api === "gl" && state.version >= 42)) {
        refuse("Indirect draws are checked only in OpenGL 4.2 or later contexts");
    }

    const buffer = requireUsable(boundBuffer(state, target), "The indirect buffer binding");
    requireOffset(offset, "The indirect offset");

    if (offset % 4 !== 0 || stride % 4 !== 0) {
        refuse("Indirect offsets and strides must be multiples of 4");
    }

    const bytes = commands === 0 ? 0 : (commands - 1) * stride + commandBytes;

    if (offset + bytes > buffer.size) {
        refuse("The draw reads commands past the end of the indirect buffer");
    }

    const words = new Uint32Array(bytes / 4);

    if (bytes > 0) {
        glMemoryBarrier(BUFFER_UPDATE_BARRIER_BIT);
        glGetBufferSubData(target, offset, bytes, words);
    }

    return words;
};

const commandStride = (stride: number, commandBytes: number): number => {
    if (stride !== 0 && stride < commandBytes) {
        refuse("An indirect stride must be 0 or at least the size of one command");
    }

    return stride === 0 ? commandBytes : stride;
};

const indirectCount = (offset: number, maxDrawCount: number): number => {
    const state = currentState();
    requireCount(maxDrawCount, "maxdrawcount");
    const [count = 0] = readCommands(state, PARAMETER_BUFFER, offset, 1, 4, 4);

    return Math.min(count, maxDrawCount);
};

const requireArraysIndirectDraw = (offset: number, drawCount: number, stride: number): void => {
    const { state, limits } = drawState();
    requireCount(drawCount, "drawcount");
    const step = commandStride(stride, ARRAYS_COMMAND_BYTES) / 4;
    const words = readCommands(state, DRAW_INDIRECT_BUFFER, offset, drawCount, step * 4, ARRAYS_COMMAND_BYTES);

    for (let index = 0; index < drawCount; index++) {
        const [count = 0, instanceCount = 0, first = 0, baseInstance = 0] = words.subarray(
            index * step,
            index * step + 4,
        );

        checkArrays(limits, first, count, instanceCount, baseInstance);
    }
};

const requireIndexedIndirectDraw = (
    mode: number,
    type: number,
    offset: number,
    drawCount: number,
    stride: number,
): void => {
    const { state, array, limits } = drawState();
    requireCount(drawCount, "drawcount");
    const bytes = INDEX_BYTES.get(type) ?? refuse(`Unsupported index type 0x${type.toString(16)}`);
    const step = commandStride(stride, ELEMENTS_COMMAND_BYTES) / 4;
    const words = readCommands(state, DRAW_INDIRECT_BUFFER, offset, drawCount, step * 4, ELEMENTS_COMMAND_BYTES);
    const signed = new Int32Array(words.buffer);

    for (let index = 0; index < drawCount; index++) {
        const base = index * step;

        checkIndices(state, array, limits, {
            mode,
            type,
            offset: (words[base + 2] ?? 0) * bytes,
            count: words[base] ?? 0,
            instanceCount: words[base + 1] ?? 0,
            baseVertex: signed[base + 3] ?? 0,
            baseInstance: words[base + 4] ?? 0,
        });
    }
};

const createBufferRegister =
    (exists: boolean): Register =>
    () => {
        const state = currentState();

        return (names) => {
            for (const name of Array.from(names)) {
                state.group.buffers.set(name, newBuffer(name, exists));
            }
        };
    };

const trackGenBuffers: Register = createBufferRegister(false);
const trackCreateBuffers: Register = createBufferRegister(true);

const detachBuffer = (state: ContextState, buffer: BufferState): void => {
    for (const [target, bound] of state.targets) {
        if (bound === buffer) {
            state.targets.set(target, null);
        }
    }

    const array = state.current;

    if (array.element === buffer) {
        array.element = null;
    }

    for (const binding of array.bindings) {
        if (binding.buffer === buffer) {
            binding.buffer = null;
            edited(array);
        }
    }
};

const trackDeleteBuffers = (count: number, names: ArrayLike<number>): Commit => {
    const state = currentState();
    const deleted = leadingNames(names, count).flatMap((name) => state.group.buffers.get(name) ?? []);

    return () => {
        for (const buffer of deleted) {
            buffer.isDeleted = true;
            buffer.shadow = null;
            buffer.ranges.clear();
            state.group.buffers.delete(buffer.name);
            detachBuffer(state, buffer);
        }

        invalidateSizes(state);
    };
};

const trackBindBuffer = (target: number, name: number): Commit => {
    const state = currentState();
    const requirement = TARGET_REQUIREMENTS.get(target);

    if (!TARGET_BINDINGS.has(target) || (requirement !== undefined && !supports(state, requirement))) {
        refuse(`Unsupported buffer target 0x${target.toString(16)}`);
    }

    const buffer = liveBuffer(state, name);
    const kind = targetKind(target);

    if (kind !== undefined) {
        requireKind(buffer, kind);
    }

    if (target === ELEMENT_ARRAY_BUFFER) {
        requireBoundArray(state);
    }

    return () => {
        if (buffer !== null) {
            buffer.exists = true;
            setKind(buffer, kind ?? "other");
        }

        if (target === ELEMENT_ARRAY_BUFFER) {
            state.current.element = buffer;
        } else {
            state.targets.set(target, buffer);
        }
    };
};

const otherDataBuffers = (state: ContextState, names: ArrayLike<number> | null, count: number): BufferState[] => {
    if (names === null) {
        return [];
    }

    const buffers = leadingNames(names, count).flatMap((name) => liveBuffer(state, name) ?? []);

    for (const buffer of buffers) {
        requireKind(buffer, "other");
    }

    return buffers;
};

const markOtherData = (buffers: BufferState[]): void => {
    for (const buffer of buffers) {
        buffer.exists = true;
        setKind(buffer, "other");
    }
};

const trackBindBufferIndexed = (target: number, name: number): Commit => {
    const state = currentState();
    const buffer = liveBuffer(state, name);

    if (!INDEXED_TARGETS.has(target)) {
        refuse(`Unsupported indexed buffer target 0x${target.toString(16)}`);
    }

    requireKind(buffer, "other");
    const previous = trackedTarget(state, target);

    return () => {
        markOtherData(buffer === null ? [] : [buffer]);
        const bound = readBinding(TARGET_BINDINGS.get(target) ?? 0);
        const isAmbiguous = previous !== null && previous !== "unknown" && previous.isDeleted && previous.name === name;

        if (bound === name && !isAmbiguous) {
            state.targets.set(target, buffer);
        } else if (previous === "unknown" || bound !== (previous?.name ?? 0) || isAmbiguous) {
            state.targets.set(target, "unknown");
        }
    };
};

const trackBindBuffersIndexed = (target: number, count: number, names: ArrayLike<number> | null): Commit => {
    const state = currentState();

    if (!INDEXED_TARGETS.has(target)) {
        refuse(`Unsupported indexed buffer target 0x${target.toString(16)}`);
    }

    const buffers = otherDataBuffers(state, names, count);

    return () => {
        markOtherData(buffers);
    };
};

const trackTextureBuffer = (name: number): Commit => {
    const buffers = otherDataBuffers(currentState(), [name], 1);

    return () => {
        markOtherData(buffers);
    };
};

const copyBytes = (data: ArrayBufferView, size: number): Uint8Array => {
    const { buffer, byteOffset } = viewMemory(data);

    return new Uint8Array(buffer, byteOffset, size).slice();
};

const requireUnshared = (data: ArrayBufferView | null): void => {
    if (data !== null && isSharedView(data)) {
        refuse("Data for a buffer that can hold indices must not be a view of a SharedArrayBuffer");
    }
};

const readSize = (target: number | null, name: number): number => {
    cell[0] = -1;

    if (target === null) {
        glGetNamedBufferParameteriv(name, BUFFER_SIZE, cell);
    } else {
        glGetBufferParameteriv(target, BUFFER_SIZE, cell);
    }

    return cell[0] ?? -1;
};

const readImmutable = (target: number | null, name: number): boolean => {
    cell[0] = 0;

    if (target === null) {
        glGetNamedBufferParameteriv(name, BUFFER_IMMUTABLE_STORAGE, cell);
    } else {
        glGetBufferParameteriv(target, BUFFER_IMMUTABLE_STORAGE, cell);
    }

    return cell[0] === 1;
};

const zeroFill = (target: number | null, buffer: BufferState): void => {
    const zeros = new Uint8Array(buffer.size);

    if (target === null) {
        glNamedBufferSubData(buffer.name, 0, buffer.size, zeros);
    } else {
        glBufferSubData(target, 0, buffer.size, zeros);
    }
};

const clearStore = (buffer: BufferState, size: number): void => {
    if (buffer.kind === "other") {
        buffer.size = Math.max(size, 0);
        buffer.shadow = null;
    } else {
        buffer.size = 0;
        buffer.shadow = new Uint8Array(0);
    }
};

const shadowStore = (target: number | null, buffer: BufferState, store: BufferStore): void => {
    if (store.data !== null) {
        buffer.shadow = copyBytes(store.data, buffer.size);
    } else if (store.isDynamic) {
        buffer.shadow = new Uint8Array(buffer.size);
        zeroFill(target, buffer);
    } else {
        setKind(buffer, "other");
    }
};

const storeData = (state: ContextState, target: number | null, buffer: BufferState, store: BufferStore): Commit => {
    if (buffer.isImmutable) {
        refuse(`Buffer ${String(buffer.name)} has immutable storage`);
    }

    requireCount(store.size, "size");

    if (buffer.kind === "element" && store.data === null && !store.isDynamic) {
        refuse("An element array buffer with immutable storage needs initial data or DYNAMIC_STORAGE_BIT");
    }

    if (buffer.kind !== "other") {
        requireUnshared(store.data);
    }

    return () => {
        const size = readSize(target, buffer.name);
        const isApplied = size === store.size && (!store.isImmutable || readImmutable(target, buffer.name));
        invalidateSizes(state);
        markChanged(buffer);

        if (!isApplied) {
            clearStore(buffer, size);

            return;
        }

        buffer.size = size;
        buffer.isImmutable = store.isImmutable;
        buffer.isDynamic = store.isDynamic;

        if (buffer.kind !== "other") {
            shadowStore(target, buffer, store);
        }
    };
};

const requireUsage = (usage: number): void => {
    if (!USAGES.has(usage)) {
        refuse(`Unknown buffer usage 0x${usage.toString(16)}`);
    }
};

const trackBufferData = (target: number, size: number, data: ArrayBufferView | null, usage: number): Commit => {
    const state = currentState();
    requireUsage(usage);
    const buffer = requireUsable(boundBuffer(state, target), "The target");

    return storeData(state, target, buffer, { size, data, isImmutable: false, isDynamic: true });
};

const trackNamedBufferData = (name: number, size: number, data: ArrayBufferView | null, usage: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "namedBufferData");
    requireUsage(usage);

    return storeData(state, null, namedBuffer(state, name), { size, data, isImmutable: false, isDynamic: true });
};

const trackBufferStorage = (target: number, size: number, data: ArrayBufferView | null, flags: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 44 }, "bufferStorage");
    const buffer = requireUsable(boundBuffer(state, target), "The target");
    const isDynamic = (flags & DYNAMIC_STORAGE_BIT) !== 0;

    return storeData(state, target, buffer, { size, data, isImmutable: true, isDynamic });
};

const trackNamedBufferStorage = (name: number, size: number, data: ArrayBufferView | null, flags: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "namedBufferStorage");
    const isDynamic = (flags & DYNAMIC_STORAGE_BIT) !== 0;

    return storeData(state, null, namedBuffer(state, name), { size, data, isImmutable: true, isDynamic });
};

const namedBuffer = (state: ContextState, name: number): BufferState => {
    const buffer = requireUsable(liveBuffer(state, name), "The call");

    if (!buffer.exists) {
        refuse(`Buffer ${String(buffer.name)} has not been bound or created yet`);
    }

    return buffer;
};

const shadowedTarget = (state: ContextState, target: number): BufferState | null => {
    const tracked = trackedTarget(state, target);

    if (tracked === null || (tracked !== "unknown" && tracked.kind === "other" && !tracked.isDeleted)) {
        return null;
    }

    return boundBuffer(state, target);
};

const requireRange = (buffer: BufferState, offset: number, size: number): void => {
    requireOffset(offset, "offset");
    requireCount(size, "size");

    if (offset + size > buffer.size) {
        refuse(`The call writes past the end of buffer ${String(buffer.name)}`);
    }
};

const subData = (buffer: BufferState | null, offset: number, size: number, data: ArrayBufferView): Commit => {
    if (buffer === null || buffer.kind === "other") {
        return () => undefined;
    }

    requireRange(buffer, offset, size);

    if (buffer.isImmutable && !buffer.isDynamic) {
        refuse(`Buffer ${String(buffer.name)} has immutable storage without DYNAMIC_STORAGE_BIT`);
    }

    requireUnshared(data);
    const bytes = copyBytes(data, size);

    return () => {
        buffer.shadow?.set(bytes, offset);
        markChanged(buffer);
    };
};

const trackBufferSubData = (target: number, offset: number, size: number, data: ArrayBufferView): Commit =>
    subData(shadowedTarget(currentState(), target), offset, size, data);

const readBufferSubData = (target: number, offset: number, size: number, data: ArrayBufferView): void => {
    const state = currentState();
    requireSupport(state, { gl: 15, gles: 30 }, "getBufferSubData");
    requireOffset(offset, "offset");
    requireCount(size, "size");

    if (state.api === "gl") {
        glGetBufferSubData(target, offset, size, data);

        return;
    }

    if (size === 0) {
        return;
    }

    const mapped = glMapBufferRange(target, offset, size, MAP_READ_BIT) as Uint8Array | null;

    if (mapped === null) {
        return;
    }

    glUnmapBuffer(target);
    const { buffer, byteOffset } = viewMemory(data);
    new Uint8Array(buffer, byteOffset, size).set(mapped);
};

const trackNamedBufferSubData = (name: number, offset: number, size: number, data: ArrayBufferView): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "namedBufferSubData");

    return subData(namedBuffer(state, name), offset, size, data);
};

const copyData = (
    source: BufferState,
    destination: BufferState,
    range: { readOffset: number; writeOffset: number; size: number },
): Commit => {
    if (
        (source.kind === "element" && destination.kind === "other") ||
        (source.kind === "other" && destination.kind === "element")
    ) {
        refuse("Copies between index data and other data are not allowed");
    }

    if (destination.kind === "other") {
        return () => undefined;
    }

    requireRange(source, range.readOffset, range.size);
    requireRange(destination, range.writeOffset, range.size);

    if (source === destination && Math.abs(range.readOffset - range.writeOffset) < range.size) {
        refuse("Copies within one buffer must not overlap");
    }

    return () => {
        if (source.kind === "other") {
            setKind(destination, "other");

            return;
        }

        const bytes = source.shadow?.slice(range.readOffset, range.readOffset + range.size) ?? new Uint8Array(0);
        destination.shadow?.set(bytes, range.writeOffset);
        markChanged(destination);
    };
};

const trackCopyBufferSubData = (
    readTarget: number,
    writeTarget: number,
    readOffset: number,
    writeOffset: number,
    size: number,
): Commit => {
    const state = currentState();
    const source = requireUsable(boundBuffer(state, readTarget), "The read target");
    const destination = requireUsable(boundBuffer(state, writeTarget), "The write target");

    return copyData(source, destination, { readOffset, writeOffset, size });
};

const trackCopyNamedBufferSubData = (
    readName: number,
    writeName: number,
    readOffset: number,
    writeOffset: number,
    size: number,
): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "copyNamedBufferSubData");

    return copyData(namedBuffer(state, readName), namedBuffer(state, writeName), { readOffset, writeOffset, size });
};

const clearOrInvalidate = (buffer: BufferState | null): Commit => {
    if (buffer?.kind === "element") {
        refuse(`Buffer ${String(buffer.name)} holds indices; write them with bufferSubData`);
    }

    return () => {
        if (buffer !== null) {
            setKind(buffer, "other");
        }
    };
};

const trackClearBuffer = (target: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 43 }, "clearBufferData");

    return clearOrInvalidate(shadowedTarget(state, target));
};

const trackNamedBufferEdit = (name: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 43 }, "This buffer command");

    return clearOrInvalidate(namedBuffer(state, name));
};

const createArrayRegister =
    (exists: boolean): Register =>
    () => {
        const state = currentState();

        return (names) => {
            for (const name of Array.from(names)) {
                state.arrays.set(name, newVertexArray(name, exists, state.maxAttributes, state.maxBindings));
            }
        };
    };

const trackGenVertexArrays: Register = createArrayRegister(false);
const trackCreateVertexArrays: Register = createArrayRegister(true);

const trackDeleteVertexArrays = (count: number, names: ArrayLike<number>): Commit => {
    const state = currentState();
    const deleted = leadingNames(names, count).filter((name) => name !== 0);

    return () => {
        for (const name of deleted) {
            if (state.current.name === name) {
                state.current = state.arrays.get(0) ?? state.current;
            }

            state.arrays.delete(name);
        }
    };
};

const trackBindVertexArray = (name: number): Commit => {
    const state = currentState();

    const array =
        state.arrays.get(name) ?? refuse(`Vertex array ${String(name)} was not created through these bindings`);

    return () => {
        array.exists = true;
        state.current = array;
    };
};

const setPointer = (
    state: ContextState,
    attributeClass: AttributeClass,
    pointer: { index: number; size: number; type: number; normalized: boolean; stride: number; offset: number },
): Commit => {
    requireAttributeIndex(state, pointer.index);
    const bytes = attributeBytes(state, attributeClass, pointer);
    requireStride(state, pointer.stride);
    requireOffset(pointer.offset, "A vertex attribute offset");
    const array = requireArrayEdit(state);
    const source = boundBuffer(state, ARRAY_BUFFER);

    if (source === null && pointer.offset !== 0) {
        refuse("A vertex attribute offset needs a buffer bound to ARRAY_BUFFER");
    }

    return () => {
        const attribute = attributeFor(array, pointer.index);
        const binding = bindingFor(array, pointer.index);
        attribute.bytes = bytes;
        attribute.relativeOffset = 0;
        attribute.binding = pointer.index;
        binding.buffer = source;
        binding.offset = pointer.offset;
        binding.stride = pointer.stride === 0 ? bytes : pointer.stride;
        edited(array);
    };
};

const trackVertexAttribPointer = (
    index: number,
    size: number,
    type: number,
    normalized: boolean,
    stride: number,
    offset: number,
): Commit => setPointer(currentState(), "float", { index, size, type, normalized, stride, offset });

const trackVertexAttribIPointer = (index: number, size: number, type: number, stride: number, offset: number): Commit =>
    setPointer(currentState(), "integer", { index, size, type, normalized: false, stride, offset });

const trackVertexAttribLPointer = (
    index: number,
    size: number,
    type: number,
    stride: number,
    offset: number,
): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 41 }, "vertexAttribLPointer");

    return setPointer(state, "long", { index, size, type, normalized: false, stride, offset });
};

const setEnabled = (state: ContextState, array: VertexArray, index: number, isEnabled: boolean): Commit => {
    requireAttributeIndex(state, index);

    return () => {
        attributeFor(array, index).isEnabled = isEnabled;
        edited(array);
    };
};

const trackEnableVertexAttribArray = (index: number): Commit => {
    const state = currentState();

    return setEnabled(state, requireArrayEdit(state), index, true);
};

const trackDisableVertexAttribArray = (index: number): Commit => {
    const state = currentState();

    return setEnabled(state, requireArrayEdit(state), index, false);
};

const trackEnableVertexArrayAttrib = (name: number, index: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "enableVertexArrayAttrib");

    return setEnabled(state, namedArray(state, name), index, true);
};

const trackDisableVertexArrayAttrib = (name: number, index: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "disableVertexArrayAttrib");

    return setEnabled(state, namedArray(state, name), index, false);
};

const trackVertexAttribDivisor = (index: number, divisor: number): Commit => {
    const state = currentState();
    requireAttributeIndex(state, index);
    const array = requireArrayEdit(state);

    return () => {
        attributeFor(array, index).binding = index;
        bindingFor(array, index).divisor = divisor;
        edited(array);
    };
};

const setFormat = (
    state: ContextState,
    array: VertexArray,
    attributeClass: AttributeClass,
    format: { index: number; size: number; type: number; normalized: boolean; relativeOffset: number },
): Commit => {
    requireAttributeIndex(state, format.index);
    const bytes = attributeBytes(state, attributeClass, format);

    if (!(format.relativeOffset >= 0 && format.relativeOffset <= state.maxRelativeOffset)) {
        refuse("A relative offset is outside 0 to MAX_VERTEX_ATTRIB_RELATIVE_OFFSET");
    }

    return () => {
        const attribute = attributeFor(array, format.index);
        attribute.bytes = bytes;
        attribute.relativeOffset = format.relativeOffset;
        edited(array);
    };
};

const trackVertexAttribFormat = (
    index: number,
    size: number,
    type: number,
    normalized: boolean,
    relativeOffset: number,
): Commit => {
    const state = currentState();
    requireSupport(state, ATTRIB_BINDING, "vertexAttribFormat");

    return setFormat(state, requireArrayEdit(state), "float", { index, size, type, normalized, relativeOffset });
};

const trackVertexAttribIFormat = (index: number, size: number, type: number, relativeOffset: number): Commit => {
    const state = currentState();
    requireSupport(state, ATTRIB_BINDING, "vertexAttribIFormat");

    return setFormat(state, requireArrayEdit(state), "integer", {
        index,
        size,
        type,
        normalized: false,
        relativeOffset,
    });
};

const trackVertexAttribLFormat = (index: number, size: number, type: number, relativeOffset: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 43 }, "vertexAttribLFormat");

    return setFormat(state, requireArrayEdit(state), "long", { index, size, type, normalized: false, relativeOffset });
};

const trackVertexArrayAttribFormat = (
    name: number,
    index: number,
    size: number,
    type: number,
    normalized: boolean,
    relativeOffset: number,
): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "vertexArrayAttribFormat");

    return setFormat(state, namedArray(state, name), "float", { index, size, type, normalized, relativeOffset });
};

const trackVertexArrayAttribIFormat = (
    name: number,
    index: number,
    size: number,
    type: number,
    relativeOffset: number,
): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "vertexArrayAttribIFormat");

    return setFormat(state, namedArray(state, name), "integer", {
        index,
        size,
        type,
        normalized: false,
        relativeOffset,
    });
};

const trackVertexArrayAttribLFormat = (
    name: number,
    index: number,
    size: number,
    type: number,
    relativeOffset: number,
): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "vertexArrayAttribLFormat");

    return setFormat(state, namedArray(state, name), "long", { index, size, type, normalized: false, relativeOffset });
};

const setAttributeBinding = (state: ContextState, array: VertexArray, index: number, binding: number): Commit => {
    requireAttributeIndex(state, index);
    requireBindingIndex(state, binding);

    return () => {
        attributeFor(array, index).binding = binding;
        edited(array);
    };
};

const trackVertexAttribBinding = (index: number, binding: number): Commit => {
    const state = currentState();
    requireSupport(state, ATTRIB_BINDING, "vertexAttribBinding");

    return setAttributeBinding(state, requireArrayEdit(state), index, binding);
};

const trackVertexArrayAttribBinding = (name: number, index: number, binding: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "vertexArrayAttribBinding");

    return setAttributeBinding(state, namedArray(state, name), index, binding);
};

const setDivisor = (state: ContextState, array: VertexArray, index: number, divisor: number): Commit => {
    requireBindingIndex(state, index);

    return () => {
        bindingFor(array, index).divisor = divisor;
        edited(array);
    };
};

const trackVertexBindingDivisor = (index: number, divisor: number): Commit => {
    const state = currentState();
    requireSupport(state, ATTRIB_BINDING, "vertexBindingDivisor");

    return setDivisor(state, requireArrayEdit(state), index, divisor);
};

const trackVertexArrayBindingDivisor = (name: number, index: number, divisor: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "vertexArrayBindingDivisor");

    return setDivisor(state, namedArray(state, name), index, divisor);
};

const setVertexBuffers = (
    state: ContextState,
    array: VertexArray,
    buffers: {
        first: number;
        names: ArrayLike<number> | null;
        offsets: ArrayLike<number>;
        strides: ArrayLike<number>;
        count: number;
    },
    mustExist: boolean,
): Commit => {
    requireCount(buffers.count, "count");
    requireBindingIndex(state, buffers.first);
    requireBindingIndex(state, buffers.first + Math.max(buffers.count, 1) - 1);

    const bound = Array.from({ length: buffers.count }, (_, index) => {
        const buffer = buffers.names === null ? null : liveBuffer(state, buffers.names[index] ?? 0);

        if (mustExist && buffer?.exists === false) {
            refuse(`Buffer ${String(buffer.name)} has not been bound or created yet`);
        }

        const offset = buffers.names === null ? 0 : (buffers.offsets[index] ?? 0);
        const stride = buffers.names === null ? 16 : (buffers.strides[index] ?? 0);
        requireKind(buffer, "other");
        requireOffset(offset, "A vertex buffer offset");
        requireStride(state, stride);

        return { buffer, offset, stride };
    });

    return () => {
        for (const [index, { buffer, offset, stride }] of bound.entries()) {
            const binding = bindingFor(array, buffers.first + index);
            markOtherData(buffer === null ? [] : [buffer]);
            binding.buffer = buffer;
            binding.offset = offset;
            binding.stride = stride;
        }

        edited(array);
    };
};

const trackBindVertexBuffer = (index: number, name: number, offset: number, stride: number): Commit => {
    const state = currentState();
    requireSupport(state, ATTRIB_BINDING, "bindVertexBuffer");

    return setVertexBuffers(
        state,
        requireArrayEdit(state),
        {
            first: index,
            names: [name],
            offsets: [offset],
            strides: [stride],
            count: 1,
        },
        false,
    );
};

const trackBindVertexBuffers = (
    first: number,
    count: number,
    names: ArrayLike<number> | null,
    offsets: ArrayLike<number> | null,
    strides: ArrayLike<number> | null,
): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 44 }, "bindVertexBuffers");

    return setVertexBuffers(
        state,
        requireArrayEdit(state),
        {
            first,
            names,
            offsets: offsets ?? [],
            strides: strides ?? [],
            count,
        },
        true,
    );
};

const trackVertexArrayVertexBuffer = (
    array: number,
    index: number,
    name: number,
    offset: number,
    stride: number,
): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "vertexArrayVertexBuffer");

    return setVertexBuffers(
        state,
        namedArray(state, array),
        {
            first: index,
            names: [name],
            offsets: [offset],
            strides: [stride],
            count: 1,
        },
        true,
    );
};

const trackVertexArrayVertexBuffers = (
    array: number,
    first: number,
    count: number,
    names: ArrayLike<number> | null,
    offsets: ArrayLike<number> | null,
    strides: ArrayLike<number> | null,
): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "vertexArrayVertexBuffers");

    return setVertexBuffers(
        state,
        namedArray(state, array),
        {
            first,
            names,
            offsets: offsets ?? [],
            strides: strides ?? [],
            count,
        },
        true,
    );
};

const trackVertexArrayElementBuffer = (array: number, name: number): Commit => {
    const state = currentState();
    requireSupport(state, { gl: 45 }, "vertexArrayElementBuffer");
    const target = namedArray(state, array);
    const buffer = name === 0 ? null : namedBuffer(state, name);
    requireKind(buffer, "element");

    return () => {
        if (buffer !== null) {
            buffer.exists = true;
            setKind(buffer, "element");
        }

        target.element = buffer;
    };
};

export {
    elementCount,
    indirectCount,
    isSharedView,
    readBufferSubData,
    readInt64,
    readInteger,
    readSize,
    readUnsigned,
    requireArraysDraw,
    requireArraysIndirectDraw,
    requireCurrentContext,
    requireIndexedDraw,
    requireIndexedIndirectDraw,
    requireMultiArraysDraw,
    requireMultiIndexedDraw,
    requireNoQueryBuffer,
    requireRangeIndexedDraw,
    trackBindBuffer,
    trackBindBufferIndexed,
    trackBindBuffersIndexed,
    trackBindVertexArray,
    trackBindVertexBuffer,
    trackBindVertexBuffers,
    trackBufferData,
    trackBufferStorage,
    trackBufferSubData,
    trackClearBuffer,
    trackedContexts,
    trackCopyBufferSubData,
    trackCopyNamedBufferSubData,
    trackCreateBuffers,
    trackCreateVertexArrays,
    trackDeleteBuffers,
    trackDeleteVertexArrays,
    trackDisableVertexArrayAttrib,
    trackDisableVertexAttribArray,
    trackEnableVertexArrayAttrib,
    trackEnableVertexAttribArray,
    trackGenBuffers,
    trackGenVertexArrays,
    trackNamedBufferData,
    trackNamedBufferEdit,
    trackNamedBufferStorage,
    trackNamedBufferSubData,
    trackTextureBuffer,
    trackVertexArrayAttribBinding,
    trackVertexArrayAttribFormat,
    trackVertexArrayAttribIFormat,
    trackVertexArrayAttribLFormat,
    trackVertexArrayBindingDivisor,
    trackVertexArrayElementBuffer,
    trackVertexArrayVertexBuffer,
    trackVertexArrayVertexBuffers,
    trackVertexAttribBinding,
    trackVertexAttribDivisor,
    trackVertexAttribFormat,
    trackVertexAttribIFormat,
    trackVertexAttribIPointer,
    trackVertexAttribLFormat,
    trackVertexAttribLPointer,
    trackVertexAttribPointer,
    trackVertexBindingDivisor,
    versionString,
    viewMemory,
};
