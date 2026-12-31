import { sanitizeIdentifier, sortStrings, sortStringsBy } from "@gtkx/utils";
import type { GlPixelTransfer, GlTrackedCommand } from "./checks.js";
import { buildDocContext, type GlDocContext } from "./doc-context.js";
import { buildExtensionIndex } from "./extensions.js";
import { type GlCommand, type GlEnum, type GlRegistry, loadGlRegistry } from "./model.js";
import {
    type EnumRow,
    renderCommandsModule,
    renderEnumsModule,
    renderLibModule,
    renderTypesModule,
} from "./modules.js";
import { paramPairAt } from "./param-pair.js";
import {
    type CommandPlan,
    type GlExclusionReason,
    type GlPlanPolicy,
    type GlScalar,
    type ParamPlan,
    planCommand,
} from "./plan.js";
import { deriveDeleteSingular, deriveGenSingular, renderCommand, type RenderedCommand } from "./render.js";
import { type GlSelection, type GlSubset, type GlSymbolProvenance, resolveEnum, selectSubset } from "./select.js";

type GlExclusion = {
    command: string;
    reason: GlExclusionReason;
};

type GlGenerationReport = {
    selection: GlSelection;
    selectedCommands: number;
    emittedCommands: number;
    derivedSingulars: number;
    exclusions: GlExclusion[];
    enumExclusions: string[];
    coreRemovals: GlSubset["removed"];
};

type GlGenerationResult = {
    files: Map<string, string>;
    report: GlGenerationReport;
};

type GroupBearingParamPlan = Extract<ParamPlan, { kind: "scalar" | "array-in" | "ref-out" | "ref-array-out" }>;

type GlGenerationOptions = {
    registryPath: string;
    overrideExports: Set<string>;
};

type OkPlan = CommandPlan & { isOk: true };

type PlannedSelection = {
    okPlans: OkPlan[];
    planFeatures: Map<string, GlSymbolProvenance>;
    exclusions: GlExclusion[];
};

type EnumSelection = {
    rows: EnumRow[];
    enumExclusions: string[];
};

type RenderedCommands = {
    rendered: RenderedCommand[];
    singulars: RenderedCommand[];
};

const BYTE_OFFSET_PARAMS: Set<string> = new Set([
    "glVertexAttribPointer:pointer",
    "glVertexAttribIPointer:pointer",
    "glVertexAttribLPointer:pointer",
    "glDrawElements:indices",
    "glDrawRangeElements:indices",
    "glDrawElementsBaseVertex:indices",
    "glDrawRangeElementsBaseVertex:indices",
    "glDrawElementsInstanced:indices",
    "glDrawElementsInstancedBaseVertex:indices",
    "glDrawElementsInstancedBaseInstance:indices",
    "glDrawElementsInstancedBaseVertexBaseInstance:indices",
    "glMultiDrawElements:indices",
    "glMultiDrawElementsBaseVertex:indices",
    "glDrawArraysIndirect:indirect",
    "glDrawElementsIndirect:indirect",
    "glMultiDrawArraysIndirect:indirect",
    "glMultiDrawElementsIndirect:indirect",
    "glMultiDrawArraysIndirectCount:indirect",
    "glMultiDrawElementsIndirectCount:indirect",
]);

const UNVALIDATED_DRAWS: Set<string> = new Set([
    "glDrawTransformFeedback",
    "glDrawTransformFeedbackInstanced",
    "glDrawTransformFeedbackStream",
    "glDrawTransformFeedbackStreamInstanced",
]);

const NEEDS_CONTEXT = "When no `GdkGLContext` is current.";
const CHANGED_ARRAY = "When the bound vertex array was changed outside these bindings.";
const UNKNOWN_BUFFER = "When a buffer was not created through these bindings or has been deleted.";
const UNAVAILABLE = "When the command is not available in the current context.";

const DRAW_THROWS = [
    NEEDS_CONTEXT,
    CHANGED_ARRAY,
    "When an enabled vertex attribute array has no buffer, as after its buffer was deleted while the vertex array was bound.",
    "When the draw reads vertices or instances past the end of an enabled vertex attribute's buffer, or a count is negative.",
];

const INDEXED_THROWS = [
    ...DRAW_THROWS,
    "When an index selects a vertex past the end of an enabled vertex attribute's buffer. The restart index selects no vertex while primitive restart is enabled, but a `GL_PATCHES` draw reads it as a vertex index unless `GL_PRIMITIVE_RESTART_FOR_PATCHES_SUPPORTED` is true.",
    "When no element array buffer is bound, or the indices are misaligned, negative or run past its end.",
];

const INDIRECT_THROWS = [
    "When the context is not OpenGL 4.2 or later, or no buffer is bound to `GL_DRAW_INDIRECT_BUFFER`.",
    "When the commands run past the end of the indirect buffer, or the offset or stride is misaligned.",
];

const BIND_THROWS = [
    NEEDS_CONTEXT,
    UNKNOWN_BUFFER,
    "When the target is unknown or not available in the current context.",
    "When a buffer that holds indices is bound to a target other than `GL_ELEMENT_ARRAY_BUFFER` or a copy target, or a buffer that holds other data to `GL_ELEMENT_ARRAY_BUFFER`.",
];

const DATA_THROWS = [
    NEEDS_CONTEXT,
    "When no buffer is bound to the target, or the buffer was not created through these bindings or has been deleted.",
    "When the buffer bound to the target was changed outside these bindings.",
    "When the size, offset or usage is invalid, the range runs past the end of the buffer, or the buffer's storage does not allow the write.",
];

const WRITE_THROWS = [
    ...DATA_THROWS,
    "When the buffer can hold indices and the data is a view of a `SharedArrayBuffer`.",
];

const ARRAY_THROWS = [
    NEEDS_CONTEXT,
    UNAVAILABLE,
    CHANGED_ARRAY,
    "When an index, size, type, stride, offset or binding is outside what the context accepts.",
];

const NAMED_ARRAY_THROWS = [
    NEEDS_CONTEXT,
    UNAVAILABLE,
    "When the vertex array or a buffer was not created through these bindings.",
    "When an index, size, type, stride, offset or binding is outside what the context accepts.",
];

const QUERY_RESULT_THROWS = [NEEDS_CONTEXT, "When a buffer is bound to `QUERY_BUFFER`."];

const PIXEL_TRANSFER_PARAMS: Map<string, GlPixelTransfer> = new Map([
    ["glTexImage1D:pixels", "unpack"],
    ["glTexImage2D:pixels", "unpack"],
    ["glTexImage3D:pixels", "unpack"],
    ["glTexSubImage1D:pixels", "unpack"],
    ["glTexSubImage2D:pixels", "unpack"],
    ["glTexSubImage3D:pixels", "unpack"],
    ["glTextureSubImage1D:pixels", "unpack"],
    ["glTextureSubImage2D:pixels", "unpack"],
    ["glTextureSubImage3D:pixels", "unpack"],
    ["glCompressedTexImage1D:data", "compressed-unpack"],
    ["glCompressedTexImage2D:data", "compressed-unpack"],
    ["glCompressedTexImage3D:data", "compressed-unpack"],
    ["glCompressedTexSubImage1D:data", "compressed-unpack"],
    ["glCompressedTexSubImage2D:data", "compressed-unpack"],
    ["glCompressedTexSubImage3D:data", "compressed-unpack"],
    ["glCompressedTextureSubImage1D:data", "compressed-unpack"],
    ["glCompressedTextureSubImage2D:data", "compressed-unpack"],
    ["glCompressedTextureSubImage3D:data", "compressed-unpack"],
    ["glReadPixels:pixels", "pack"],
    ["glReadnPixels:data", "pack"],
    ["glGetnTexImage:pixels", "pack"],
    ["glGetTextureImage:pixels", "pack"],
    ["glGetTextureSubImage:pixels", "pack"],
    ["glGetnCompressedTexImage:pixels", "pack"],
    ["glGetCompressedTextureImage:pixels", "pack"],
    ["glGetCompressedTextureSubImage:pixels", "pack"],
]);

const NULLABLE_DATA_COMMANDS: Set<string> = new Set([
    "glTexImage1D",
    "glTexImage2D",
    "glTexImage3D",
    "glBufferData",
    "glNamedBufferData",
    "glBufferStorage",
    "glNamedBufferStorage",
    "glClearBufferData",
    "glClearBufferSubData",
    "glClearNamedBufferData",
    "glClearNamedBufferSubData",
    "glClearTexImage",
    "glClearTexSubImage",
]);

const VALUE_COUNT_GROUPS: Map<string, string> = new Map([
    ["TextureParameterName", "textureParameterValues"],
    ["SamplerParameterF", "textureParameterValues"],
    ["SamplerParameterI", "textureParameterValues"],
    ["PointParameterNameARB", "pointParameterValues"],
    ["PatchParameterName", "patchParameterValues"],
    ["Buffer", "clearValueCount"],
]);

const SYNC_POINTER_PARAMS: Set<string> = new Set(["glObjectPtrLabel:ptr", "glGetObjectPtrLabel:ptr"]);

const LENGTH_CORRECTIONS: Map<string, string> = new Map([
    ["glTextureSubImage1D:pixels", "COMPSIZE(format,type,width)"],
    ["glTextureSubImage2D:pixels", "COMPSIZE(format,type,width,height)"],
    ["glTextureSubImage3D:pixels", "COMPSIZE(format,type,width,height,depth)"],
    ["glViewportArrayv:v", "count*4"],
    ["glScissorArrayv:v", "count*4"],
    ["glDepthRangeArrayv:v", "count*2"],
]);

const SINGLE_VALUED_QUERIES: Set<string> = new Set([
    "glGetShaderiv",
    "glGetProgramiv",
    "glGetProgramPipelineiv",
    "glGetBufferParameteriv",
    "glGetBufferParameteri64v",
    "glGetRenderbufferParameteriv",
    "glGetFramebufferParameteriv",
    "glGetFramebufferAttachmentParameteriv",
    "glGetQueryiv",
    "glGetQueryObjectiv",
    "glGetQueryObjectuiv",
    "glGetQueryObjecti64v",
    "glGetQueryObjectui64v",
    "glGetTransformFeedbackiv",
    "glGetVertexArrayiv",
    "glGetTexParameterfv",
    "glGetTexParameteriv",
    "glGetTexParameterIiv",
    "glGetTexParameterIuiv",
    "glGetTexLevelParameterfv",
    "glGetTexLevelParameteriv",
    "glGetSamplerParameterfv",
    "glGetSamplerParameteriv",
    "glGetSamplerParameterIiv",
    "glGetSamplerParameterIuiv",
]);

const QUERY_CAPACITIES: Map<string, number> = new Map([
    ["glGetProgramiv", 3],
    ["glGetTextureParameterfv", 4],
    ["glGetTextureParameteriv", 4],
    ["glGetTextureParameterIiv", 4],
    ["glGetTextureParameterIuiv", 4],
    ["glGetTexParameterfv", 4],
    ["glGetTexParameteriv", 4],
    ["glGetTexParameterIiv", 4],
    ["glGetTexParameterIuiv", 4],
    ["glGetSamplerParameterfv", 4],
    ["glGetSamplerParameteriv", 4],
    ["glGetSamplerParameterIiv", 4],
    ["glGetSamplerParameterIuiv", 4],
    ["glGetVertexAttribIiv", 4],
    ["glGetVertexAttribIuiv", 4],
]);

const OVERRIDE_OWNED: Set<string> = new Set([
    "glGetBufferSubData",
    "glGetDebugMessageLog",
    "glGetShaderInfoLog",
    "glGetProgramInfoLog",
    "glGetProgramPipelineInfoLog",
    "glGetUniformdv",
    "glGetUniformfv",
    "glGetUniformiv",
    "glGetUniformuiv",
]);

const TRACKED_COMMAND_NAME =
    /^gl((Multi)?Draw(Arrays|Elements|RangeElements|TransformFeedback)|(Gen|Create|Delete)(Buffers|VertexArrays)$|Bind(Buffer|Buffers|VertexArray|VertexBuffer)|(Named)?Buffer(Data|SubData|Storage)$|Copy(Named)?BufferSubData|Clear(Named)?Buffer(Sub)?Data|InvalidateBuffer|Tex(ture)?Buffer|GetQueryBufferObject|VertexAttrib[IL]?(Pointer|Format|Binding|Divisor)|VertexBindingDivisor|(Enable|Disable)Vertex|VertexArray(Attrib|Binding|VertexBuffer|ElementBuffer))/;

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const GROUP_BEARING_PARAM_KINDS: Set<ParamPlan["kind"]> = new Set(["scalar", "array-in", "ref-out", "ref-array-out"]);
const GL_SELECTION: GlSelection = { api: "gl", version: 4.6, profile: "core" };

const tracked = (
    helper: string,
    args: string,
    commits: GlTrackedCommand["commits"],
    throws: string[],
): GlTrackedCommand => ({ helper, args, commits, throws });

const TRACKED_COMMANDS: Map<string, GlTrackedCommand> = new Map([
    ["glDrawArrays", tracked("requireArraysDraw", "first, count, 1, 0", "none", DRAW_THROWS)],
    ["glDrawArraysInstanced", tracked("requireArraysDraw", "first, count, instancecount, 0", "none", DRAW_THROWS)],
    [
        "glDrawArraysInstancedBaseInstance",
        tracked("requireArraysDraw", "first, count, instancecount, baseinstance", "none", DRAW_THROWS),
    ],
    ["glMultiDrawArrays", tracked("requireMultiArraysDraw", "first, count, drawcount", "none", DRAW_THROWS)],
    ["glDrawElements", tracked("requireIndexedDraw", "mode, type, indices, count, 1, 0, 0", "none", INDEXED_THROWS)],
    [
        "glDrawElementsBaseVertex",
        tracked("requireIndexedDraw", "mode, type, indices, count, 1, basevertex, 0", "none", INDEXED_THROWS),
    ],
    [
        "glDrawElementsInstanced",
        tracked("requireIndexedDraw", "mode, type, indices, count, instancecount, 0, 0", "none", INDEXED_THROWS),
    ],
    [
        "glDrawElementsInstancedBaseInstance",
        tracked(
            "requireIndexedDraw",
            "mode, type, indices, count, instancecount, 0, baseinstance",
            "none",
            INDEXED_THROWS,
        ),
    ],
    [
        "glDrawElementsInstancedBaseVertex",
        tracked(
            "requireIndexedDraw",
            "mode, type, indices, count, instancecount, basevertex, 0",
            "none",
            INDEXED_THROWS,
        ),
    ],
    [
        "glDrawElementsInstancedBaseVertexBaseInstance",
        tracked(
            "requireIndexedDraw",
            "mode, type, indices, count, instancecount, basevertex, baseinstance",
            "none",
            INDEXED_THROWS,
        ),
    ],
    [
        "glDrawRangeElements",
        tracked("requireRangeIndexedDraw", "mode, start, end, type, indices, count, 0", "none", [
            ...INDEXED_THROWS,
            "When `end` is less than `start`, or the declared range is past the end of an enabled vertex attribute's buffer.",
        ]),
    ],
    [
        "glDrawRangeElementsBaseVertex",
        tracked("requireRangeIndexedDraw", "mode, start, end, type, indices, count, basevertex", "none", [
            ...INDEXED_THROWS,
            "When `end` is less than `start`, or the declared range is past the end of an enabled vertex attribute's buffer.",
        ]),
    ],
    [
        "glMultiDrawElements",
        tracked("requireMultiIndexedDraw", "mode, type, indices, count, drawcount, null", "none", INDEXED_THROWS),
    ],
    [
        "glMultiDrawElementsBaseVertex",
        tracked("requireMultiIndexedDraw", "mode, type, indices, count, drawcount, basevertex", "none", INDEXED_THROWS),
    ],
    [
        "glDrawArraysIndirect",
        tracked("requireArraysIndirectDraw", "indirect, 1, 0", "none", [...DRAW_THROWS, ...INDIRECT_THROWS]),
    ],
    [
        "glMultiDrawArraysIndirect",
        tracked("requireArraysIndirectDraw", "indirect, drawcount, stride", "none", [
            ...DRAW_THROWS,
            ...INDIRECT_THROWS,
        ]),
    ],
    [
        "glMultiDrawArraysIndirectCount",
        tracked("requireArraysIndirectDraw", "indirect, indirectCount(drawcount, maxdrawcount), stride", "none", [
            ...DRAW_THROWS,
            ...INDIRECT_THROWS,
            "When no buffer is bound to `GL_PARAMETER_BUFFER` or the count runs past its end.",
        ]),
    ],
    [
        "glDrawElementsIndirect",
        tracked("requireIndexedIndirectDraw", "mode, type, indirect, 1, 0", "none", [
            ...INDEXED_THROWS,
            ...INDIRECT_THROWS,
        ]),
    ],
    [
        "glMultiDrawElementsIndirect",
        tracked("requireIndexedIndirectDraw", "mode, type, indirect, drawcount, stride", "none", [
            ...INDEXED_THROWS,
            ...INDIRECT_THROWS,
        ]),
    ],
    [
        "glMultiDrawElementsIndirectCount",
        tracked(
            "requireIndexedIndirectDraw",
            "mode, type, indirect, indirectCount(drawcount, maxdrawcount), stride",
            "none",
            [
                ...INDEXED_THROWS,
                ...INDIRECT_THROWS,
                "When no buffer is bound to `GL_PARAMETER_BUFFER` or the count runs past its end.",
            ],
        ),
    ],
    ["glGetQueryObjectiv", tracked("requireNoQueryBuffer", "", "none", QUERY_RESULT_THROWS)],
    ["glGetQueryObjectuiv", tracked("requireNoQueryBuffer", "", "none", QUERY_RESULT_THROWS)],
    ["glGetQueryObjecti64v", tracked("requireNoQueryBuffer", "", "none", QUERY_RESULT_THROWS)],
    ["glGetQueryObjectui64v", tracked("requireNoQueryBuffer", "", "none", QUERY_RESULT_THROWS)],
    ["glGenBuffers", tracked("trackGenBuffers", "", "result", [NEEDS_CONTEXT])],
    ["glCreateBuffers", tracked("trackCreateBuffers", "", "result", [NEEDS_CONTEXT])],
    ["glDeleteBuffers", tracked("trackDeleteBuffers", "n, buffers", "call", [NEEDS_CONTEXT])],
    ["glBindBuffer", tracked("trackBindBuffer", "target, buffer", "call", [...BIND_THROWS, CHANGED_ARRAY])],
    ["glBindBufferBase", tracked("trackBindBufferIndexed", "target, buffer", "call", BIND_THROWS)],
    ["glBindBufferRange", tracked("trackBindBufferIndexed", "target, buffer", "call", BIND_THROWS)],
    ["glBindBuffersBase", tracked("trackBindBuffersIndexed", "target, count, buffers", "call", BIND_THROWS)],
    ["glBindBuffersRange", tracked("trackBindBuffersIndexed", "target, count, buffers", "call", BIND_THROWS)],
    ["glTexBuffer", tracked("trackTextureBuffer", "buffer", "call", BIND_THROWS)],
    ["glTexBufferRange", tracked("trackTextureBuffer", "buffer", "call", BIND_THROWS)],
    ["glTextureBuffer", tracked("trackTextureBuffer", "buffer", "call", BIND_THROWS)],
    ["glTextureBufferRange", tracked("trackTextureBuffer", "buffer", "call", BIND_THROWS)],
    ["glGetQueryBufferObjecti64v", tracked("trackTextureBuffer", "buffer", "call", BIND_THROWS)],
    ["glGetQueryBufferObjectiv", tracked("trackTextureBuffer", "buffer", "call", BIND_THROWS)],
    ["glGetQueryBufferObjectui64v", tracked("trackTextureBuffer", "buffer", "call", BIND_THROWS)],
    ["glGetQueryBufferObjectuiv", tracked("trackTextureBuffer", "buffer", "call", BIND_THROWS)],
    ["glBufferData", tracked("trackBufferData", "target, size, data, usage", "call", WRITE_THROWS)],
    ["glNamedBufferData", tracked("trackNamedBufferData", "buffer, size, data, usage", "call", WRITE_THROWS)],
    ["glBufferStorage", tracked("trackBufferStorage", "target, size, data, flags", "call", WRITE_THROWS)],
    ["glNamedBufferStorage", tracked("trackNamedBufferStorage", "buffer, size, data, flags", "call", WRITE_THROWS)],
    ["glBufferSubData", tracked("trackBufferSubData", "target, offset, size, data", "call", WRITE_THROWS)],
    ["glNamedBufferSubData", tracked("trackNamedBufferSubData", "buffer, offset, size, data", "call", WRITE_THROWS)],
    [
        "glCopyBufferSubData",
        tracked("trackCopyBufferSubData", "readTarget, writeTarget, readOffset, writeOffset, size", "call", [
            ...DATA_THROWS,
            "When the copy is between a buffer that holds indices and one that holds other data.",
        ]),
    ],
    [
        "glCopyNamedBufferSubData",
        tracked("trackCopyNamedBufferSubData", "readBuffer, writeBuffer, readOffset, writeOffset, size", "call", [
            ...DATA_THROWS,
            "When the copy is between a buffer that holds indices and one that holds other data.",
        ]),
    ],
    [
        "glClearBufferData",
        tracked("trackClearBuffer", "target", "call", [...DATA_THROWS, "When the buffer holds indices."]),
    ],
    [
        "glClearBufferSubData",
        tracked("trackClearBuffer", "target", "call", [...DATA_THROWS, "When the buffer holds indices."]),
    ],
    [
        "glClearNamedBufferData",
        tracked("trackNamedBufferEdit", "buffer", "call", [...DATA_THROWS, "When the buffer holds indices."]),
    ],
    [
        "glClearNamedBufferSubData",
        tracked("trackNamedBufferEdit", "buffer", "call", [...DATA_THROWS, "When the buffer holds indices."]),
    ],
    [
        "glInvalidateBufferData",
        tracked("trackNamedBufferEdit", "buffer", "call", [...DATA_THROWS, "When the buffer holds indices."]),
    ],
    [
        "glInvalidateBufferSubData",
        tracked("trackNamedBufferEdit", "buffer", "call", [...DATA_THROWS, "When the buffer holds indices."]),
    ],
    ["glGenVertexArrays", tracked("trackGenVertexArrays", "", "result", [NEEDS_CONTEXT])],
    ["glCreateVertexArrays", tracked("trackCreateVertexArrays", "", "result", [NEEDS_CONTEXT])],
    ["glDeleteVertexArrays", tracked("trackDeleteVertexArrays", "n, arrays", "call", [NEEDS_CONTEXT])],
    [
        "glBindVertexArray",
        tracked("trackBindVertexArray", "array", "call", [
            NEEDS_CONTEXT,
            "When the vertex array was not created through these bindings.",
        ]),
    ],
    [
        "glVertexAttribPointer",
        tracked("trackVertexAttribPointer", "index, size, type, normalized, stride, pointer", "call", [
            ...ARRAY_THROWS,
            "When `pointer` is not 0 and no buffer is bound to `GL_ARRAY_BUFFER`, or the buffer bound there was changed outside these bindings.",
        ]),
    ],
    [
        "glVertexAttribIPointer",
        tracked("trackVertexAttribIPointer", "index, size, type, stride, pointer", "call", [
            ...ARRAY_THROWS,
            "When `pointer` is not 0 and no buffer is bound to `GL_ARRAY_BUFFER`, or the buffer bound there was changed outside these bindings.",
        ]),
    ],
    [
        "glVertexAttribLPointer",
        tracked("trackVertexAttribLPointer", "index, size, type, stride, pointer", "call", [
            ...ARRAY_THROWS,
            "When `pointer` is not 0 and no buffer is bound to `GL_ARRAY_BUFFER`, or the buffer bound there was changed outside these bindings.",
        ]),
    ],
    ["glEnableVertexAttribArray", tracked("trackEnableVertexAttribArray", "index", "call", ARRAY_THROWS)],
    ["glDisableVertexAttribArray", tracked("trackDisableVertexAttribArray", "index", "call", ARRAY_THROWS)],
    ["glVertexAttribDivisor", tracked("trackVertexAttribDivisor", "index, divisor", "call", ARRAY_THROWS)],
    [
        "glVertexAttribFormat",
        tracked("trackVertexAttribFormat", "attribindex, size, type, normalized, relativeoffset", "call", ARRAY_THROWS),
    ],
    [
        "glVertexAttribIFormat",
        tracked("trackVertexAttribIFormat", "attribindex, size, type, relativeoffset", "call", ARRAY_THROWS),
    ],
    [
        "glVertexAttribLFormat",
        tracked("trackVertexAttribLFormat", "attribindex, size, type, relativeoffset", "call", ARRAY_THROWS),
    ],
    ["glVertexAttribBinding", tracked("trackVertexAttribBinding", "attribindex, bindingindex", "call", ARRAY_THROWS)],
    [
        "glBindVertexBuffer",
        tracked("trackBindVertexBuffer", "bindingindex, buffer, offset, stride", "call", [
            ...ARRAY_THROWS,
            UNKNOWN_BUFFER,
        ]),
    ],
    [
        "glBindVertexBuffers",
        tracked("trackBindVertexBuffers", "first, count, buffers, offsets, strides", "call", [
            ...ARRAY_THROWS,
            UNKNOWN_BUFFER,
        ]),
    ],
    ["glVertexBindingDivisor", tracked("trackVertexBindingDivisor", "bindingindex, divisor", "call", ARRAY_THROWS)],
    ["glEnableVertexArrayAttrib", tracked("trackEnableVertexArrayAttrib", "vaobj, index", "call", NAMED_ARRAY_THROWS)],
    [
        "glDisableVertexArrayAttrib",
        tracked("trackDisableVertexArrayAttrib", "vaobj, index", "call", NAMED_ARRAY_THROWS),
    ],
    [
        "glVertexArrayAttribFormat",
        tracked(
            "trackVertexArrayAttribFormat",
            "vaobj, attribindex, size, type, normalized, relativeoffset",
            "call",
            NAMED_ARRAY_THROWS,
        ),
    ],
    [
        "glVertexArrayAttribIFormat",
        tracked(
            "trackVertexArrayAttribIFormat",
            "vaobj, attribindex, size, type, relativeoffset",
            "call",
            NAMED_ARRAY_THROWS,
        ),
    ],
    [
        "glVertexArrayAttribLFormat",
        tracked(
            "trackVertexArrayAttribLFormat",
            "vaobj, attribindex, size, type, relativeoffset",
            "call",
            NAMED_ARRAY_THROWS,
        ),
    ],
    [
        "glVertexArrayAttribBinding",
        tracked("trackVertexArrayAttribBinding", "vaobj, attribindex, bindingindex", "call", NAMED_ARRAY_THROWS),
    ],
    [
        "glVertexArrayBindingDivisor",
        tracked("trackVertexArrayBindingDivisor", "vaobj, bindingindex, divisor", "call", NAMED_ARRAY_THROWS),
    ],
    [
        "glVertexArrayVertexBuffer",
        tracked(
            "trackVertexArrayVertexBuffer",
            "vaobj, bindingindex, buffer, offset, stride",
            "call",
            NAMED_ARRAY_THROWS,
        ),
    ],
    [
        "glVertexArrayVertexBuffers",
        tracked(
            "trackVertexArrayVertexBuffers",
            "vaobj, first, count, buffers, offsets, strides",
            "call",
            NAMED_ARRAY_THROWS,
        ),
    ],
    [
        "glVertexArrayElementBuffer",
        tracked("trackVertexArrayElementBuffer", "vaobj, buffer", "call", [
            ...NAMED_ARRAY_THROWS,
            "When the buffer holds other data.",
        ]),
    ],
]);

const PLAN_POLICY: GlPlanPolicy = {
    byteOffsetParams: BYTE_OFFSET_PARAMS,
    syncPointerParams: SYNC_POINTER_PARAMS,
    singleValuedQueries: SINGLE_VALUED_QUERIES,
    queryCapacities: QUERY_CAPACITIES,
    trackedCommands: TRACKED_COMMANDS,
    pixelTransferParams: PIXEL_TRANSFER_PARAMS,
    nullableDataCommands: NULLABLE_DATA_COMMANDS,
    valueCountGroups: VALUE_COUNT_GROUPS,
};

const POLICY_COMMANDS: string[] = [
    ...TRACKED_COMMANDS.keys(),
    ...UNVALIDATED_DRAWS,
    ...NULLABLE_DATA_COMMANDS,
    ...QUERY_CAPACITIES.keys(),
    ...SINGLE_VALUED_QUERIES,
];

const POLICY_PARAMS: string[] = [
    ...BYTE_OFFSET_PARAMS,
    ...PIXEL_TRANSFER_PARAMS.keys(),
    ...SYNC_POINTER_PARAMS,
    ...LENGTH_CORRECTIONS.keys(),
];

const ES_PARAMETERS: Map<string, GlSymbolProvenance> = new Map(
    [
        "GL_ALIASED_POINT_SIZE_RANGE",
        "GL_ALPHA_BITS",
        "GL_BLUE_BITS",
        "GL_DEPTH_BITS",
        "GL_GENERATE_MIPMAP_HINT",
        "GL_GREEN_BITS",
        "GL_RED_BITS",
        "GL_STENCIL_BITS",
    ].map((name) => [name, { feature: "GL_ES_VERSION_2_0", removals: [] }]),
);

const enumExportName = (name: string): string => sanitizeIdentifier(name.startsWith("GL_") ? name.slice(3) : name);

const uppercaseAliasFor = (exportName: string): string | undefined => {
    const uppercase = exportName.toUpperCase();

    return uppercase === exportName ? undefined : uppercase;
};

const enumLiteral = (token: GlEnum): string | undefined => {
    const text = token.value.trim();
    let value: bigint;

    try {
        value = BigInt(text);
    } catch {
        return undefined;
    }

    if (value > MAX_SAFE || value < -MAX_SAFE) {
        return /^0[xX]/.test(text) ? `0x${text.slice(2).toLowerCase()}n` : `${text}n`;
    }

    if (/^0[xX]/.test(text)) {
        return `0x${text.slice(2).toLowerCase()}`;
    }

    return text;
};

const groupAliasValue = (existing: string | undefined, scalarAlias: string): string => {
    if (scalarAlias === "GLbitfield") {
        return "GLbitfield";
    }

    return existing ?? "GLenum";
};

const mergeGroupAlias = (aliases: Map<string, string>, scalar: GlScalar, group: string | undefined): void => {
    if (group === undefined) {
        return;
    }

    if (scalar.isGroupBearing !== true) {
        return;
    }

    const existing = aliases.get(group);

    if (existing === "GLbitfield") {
        return;
    }

    aliases.set(group, groupAliasValue(existing, scalar.tsAlias));
};

const isGroupBearingParam = (paramPlan: ParamPlan): paramPlan is GroupBearingParamPlan =>
    GROUP_BEARING_PARAM_KINDS.has(paramPlan.kind);

const considerParamGroup = (aliases: Map<string, string>, plan: OkPlan, index: number): void => {
    const { paramPlan, param } = paramPairAt(plan, index);

    if (paramPlan === undefined || param === undefined) {
        return;
    }

    if (isGroupBearingParam(paramPlan)) {
        mergeGroupAlias(aliases, paramPlan.scalar, param.group);
    }
};

const collectPlanGroups = (aliases: Map<string, string>, plan: OkPlan): void => {
    for (let index = 0; index < plan.params.length; index++) {
        considerParamGroup(aliases, plan, index);
    }

    if (plan.returnPlan.kind === "scalar") {
        mergeGroupAlias(aliases, plan.returnPlan.scalar, plan.command.returnGroup);
    }
};

const collectGroupAliases = (plans: OkPlan[]): Map<string, string> => {
    const aliases: Map<string, string> = new Map();

    for (const plan of plans) {
        collectPlanGroups(aliases, plan);
    }

    return aliases;
};

const assertPolicyNames = (registry: GlRegistry): void => {
    const unknownCommands = POLICY_COMMANDS.filter((name) => !registry.commands.has(name));

    const unknownParams = POLICY_PARAMS.filter((key) => {
        const [commandName = "", paramName] = key.split(":");

        return registry.commands.get(commandName)?.params.some((param) => param.name === paramName) !== true;
    });

    const unknown = [...unknownCommands, ...unknownParams];

    if (unknown.length > 0) {
        throw new Error(`The GL plan policy names symbols the registry does not define: ${unknown.join(", ")}`);
    }
};

const assertChecksCover = (commands: Iterable<string>): void => {
    const uncovered = [...commands].filter(
        (name) => TRACKED_COMMAND_NAME.test(name) && !TRACKED_COMMANDS.has(name) && !UNVALIDATED_DRAWS.has(name),
    );

    if (uncovered.length > 0) {
        throw new Error(`The GL plan policy does not track these draw or state commands: ${uncovered.join(", ")}`);
    }
};

const correctLengths = (command: GlCommand): GlCommand => ({
    ...command,
    params: command.params.map((param) => {
        const len = LENGTH_CORRECTIONS.get(`${command.name}:${param.name}`);

        return len === undefined ? param : { ...param, len };
    }),
});

const planSelectedCommand = (registry: ReturnType<typeof loadGlRegistry>, name: string): OkPlan | GlExclusion => {
    const registered = registry.commands.get(name);

    if (registered === undefined) {
        throw new Error(`Selected command ${name} is not defined in the registry`);
    }

    const command = correctLengths(registered);

    if (OVERRIDE_OWNED.has(name)) {
        return { command: name, reason: "override-owned" };
    }

    if (UNVALIDATED_DRAWS.has(name)) {
        return { command: name, reason: "unvalidated-draw" };
    }

    const plan = planCommand(command, PLAN_POLICY);

    if (!plan.isOk) {
        return { command: name, reason: plan.reason };
    }

    return plan;
};

const planSelectedCommands = (
    registry: ReturnType<typeof loadGlRegistry>,
    commandNames: Map<string, GlSymbolProvenance>,
): PlannedSelection => {
    const exclusions: GlExclusion[] = [];
    const okPlans: OkPlan[] = [];
    const planFeatures: Map<string, GlSymbolProvenance> = new Map();
    const sortedCommands = sortStringsBy(commandNames.entries(), ([key]) => key);

    for (const [name, provenance] of sortedCommands) {
        const result = planSelectedCommand(registry, name);

        if ("isOk" in result) {
            okPlans.push(result);
            planFeatures.set(name, provenance);
        } else {
            exclusions.push(result);
        }
    }

    return { okPlans, planFeatures, exclusions };
};

const buildEnumRows = (
    registry: ReturnType<typeof loadGlRegistry>,
    enumNames: Map<string, GlSymbolProvenance>,
    selection: GlSelection,
): EnumSelection => {
    const rows: EnumRow[] = [];
    const enumExclusions: string[] = [];
    const sortedEnums = sortStringsBy(enumNames.entries(), ([key]) => key);

    for (const [name, provenance] of sortedEnums) {
        const token = resolveEnum(registry, name, selection.api);
        const literal = enumLiteral(token);

        if (literal === undefined) {
            enumExclusions.push(name);
        } else {
            const exportName = enumExportName(name);
            rows.push({ token, exportName, deprecatedName: uppercaseAliasFor(exportName), literal, provenance });
        }
    }

    return { rows, enumExclusions };
};

const provenanceFor = (planFeatures: Map<string, GlSymbolProvenance>, name: string): GlSymbolProvenance => {
    const found = planFeatures.get(name);

    if (found === undefined) {
        throw new Error(`Command ${name} was planned without a selection provenance`);
    }

    return found;
};

const renderCommands = (
    plans: OkPlan[],
    planFeatures: Map<string, GlSymbolProvenance>,
    usedTypes: Set<string>,
    docs: GlDocContext,
): RenderedCommands => {
    const rendered: RenderedCommand[] = [];
    const singulars: RenderedCommand[] = [];

    for (const plan of plans) {
        const provenance = provenanceFor(planFeatures, plan.command.name);
        rendered.push(renderCommand(plan, provenance, usedTypes, docs));

        const singular =
            deriveGenSingular(plan, provenance, usedTypes, docs) ??
            deriveDeleteSingular(plan, provenance, usedTypes, docs);

        if (singular !== undefined) {
            singulars.push(singular);
        }
    }

    return { rendered, singulars };
};

const claimExportName = (exportNames: Map<string, string>, name: string, owner: string): void => {
    const existing = exportNames.get(name);

    if (existing !== undefined) {
        throw new Error(`Generated export name collision: ${name} (${existing} vs ${owner})`);
    }

    exportNames.set(name, owner);
};

const assertExportNamesDisjoint = (
    rendered: RenderedCommand[],
    singulars: RenderedCommand[],
    enumRows: EnumRow[],
    overrideExports: Set<string>,
): void => {
    const exportNames: Map<string, string> = new Map();

    for (const command of rendered) {
        claimExportName(exportNames, command.exportName, "command");
    }

    for (const singular of singulars) {
        claimExportName(exportNames, singular.exportName, "derived singular");
    }

    for (const row of enumRows) {
        claimExportName(exportNames, row.exportName, "enum constant");

        if (row.deprecatedName !== undefined) {
            claimExportName(exportNames, row.deprecatedName, "deprecated enum constant");
        }
    }

    const overrideCollisions = exportNames
        .keys()
        .filter((name) => overrideExports.has(name))
        .toArray();

    if (overrideCollisions.length > 0) {
        throw new Error(
            `Override module exports collide with generated exports: ${sortStrings(overrideCollisions).join(", ")}`,
        );
    }
};

const generateGlModules = (options: GlGenerationOptions): GlGenerationResult => {
    const selection = GL_SELECTION;
    const registry = loadGlRegistry(options.registryPath);
    assertPolicyNames(registry);
    const subset = selectSubset(registry, selection);
    assertChecksCover(subset.commands.keys());
    const { okPlans, planFeatures, exclusions } = planSelectedCommands(registry, subset.commands);
    const { rows, enumExclusions } = buildEnumRows(registry, new Map([...subset.enums, ...ES_PARAMETERS]), selection);
    const groupAliases = collectGroupAliases(okPlans);

    const docs = buildDocContext({
        registry,
        extensions: buildExtensionIndex(registry, selection),
        plans: okPlans,
        enumRows: rows,
    });

    const usedTypes: Set<string> = new Set();
    const { rendered, singulars } = renderCommands(okPlans, planFeatures, usedTypes, docs);
    assertExportNamesDisjoint(rendered, singulars, rows, options.overrideExports);

    const files: Map<string, string> = new Map([
        ["lib.ts", renderLibModule(docs)],
        ["types.ts", renderTypesModule(groupAliases, docs)],
        ["enums.ts", renderEnumsModule(rows, docs)],
        ["commands.ts", renderCommandsModule(rendered, singulars, usedTypes, docs)],
    ]);

    return {
        files,
        report: {
            selection,
            selectedCommands: subset.commands.size,
            emittedCommands: rendered.length,
            derivedSingulars: singulars.length,
            exclusions,
            enumExclusions,
            coreRemovals: subset.removed,
        },
    };
};

export { generateGlModules, type GlGenerationReport };
