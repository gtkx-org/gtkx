import { t } from "@gtkx/runtime/internal";
import type { GLenum, GLuint } from "./generated/types.js";
import { requireCurrentContext } from "./checks.js";
import {
    ACTIVE_TEXTURE,
    ALIASED_LINE_WIDTH_RANGE,
    ALIASED_POINT_SIZE_RANGE,
    ALPHA_BITS,
    ARRAY_BUFFER_BINDING,
    ATOMIC_COUNTER_BUFFER_BINDING,
    ATOMIC_COUNTER_BUFFER_SIZE,
    ATOMIC_COUNTER_BUFFER_START,
    BLEND,
    BLEND_COLOR,
    BLEND_DST_ALPHA,
    BLEND_DST_RGB,
    BLEND_EQUATION_ALPHA,
    BLEND_EQUATION_RGB,
    BLEND_SRC_ALPHA,
    BLEND_SRC_RGB,
    BLUE_BITS,
    CLAMP_READ_COLOR,
    CLIP_DEPTH_MODE,
    CLIP_DISTANCE0,
    CLIP_DISTANCE1,
    CLIP_DISTANCE2,
    CLIP_DISTANCE3,
    CLIP_DISTANCE4,
    CLIP_DISTANCE5,
    CLIP_DISTANCE6,
    CLIP_DISTANCE7,
    CLIP_ORIGIN,
    COLOR_CLEAR_VALUE,
    COLOR_LOGIC_OP,
    COLOR_WRITEMASK,
    COMPRESSED_TEXTURE_FORMATS,
    CONTEXT_FLAGS,
    CONTEXT_PROFILE_MASK,
    COPY_READ_BUFFER_BINDING,
    COPY_WRITE_BUFFER_BINDING,
    CULL_FACE,
    CULL_FACE_MODE,
    CURRENT_PROGRAM,
    DEBUG_GROUP_STACK_DEPTH,
    DEBUG_LOGGED_MESSAGES,
    DEBUG_NEXT_LOGGED_MESSAGE_LENGTH,
    DEBUG_OUTPUT,
    DEBUG_OUTPUT_SYNCHRONOUS,
    DEPTH_BITS,
    DEPTH_CLAMP,
    DEPTH_CLEAR_VALUE,
    DEPTH_FUNC,
    DEPTH_RANGE,
    DEPTH_TEST,
    DEPTH_WRITEMASK,
    DISPATCH_INDIRECT_BUFFER_BINDING,
    DITHER,
    DOUBLEBUFFER,
    DRAW_BUFFER,
    DRAW_BUFFER0,
    DRAW_BUFFER1,
    DRAW_BUFFER10,
    DRAW_BUFFER11,
    DRAW_BUFFER12,
    DRAW_BUFFER13,
    DRAW_BUFFER14,
    DRAW_BUFFER15,
    DRAW_BUFFER2,
    DRAW_BUFFER3,
    DRAW_BUFFER4,
    DRAW_BUFFER5,
    DRAW_BUFFER6,
    DRAW_BUFFER7,
    DRAW_BUFFER8,
    DRAW_BUFFER9,
    DRAW_INDIRECT_BUFFER_BINDING,
    ELEMENT_ARRAY_BUFFER_BINDING,
    FRAGMENT_INTERPOLATION_OFFSET_BITS,
    FRAGMENT_SHADER_DERIVATIVE_HINT,
    FRAMEBUFFER_BINDING,
    FRAMEBUFFER_SRGB,
    FRONT_FACE,
    GENERATE_MIPMAP_HINT,
    GREEN_BITS,
    IMAGE_BINDING_ACCESS,
    IMAGE_BINDING_FORMAT,
    IMAGE_BINDING_LAYER,
    IMAGE_BINDING_LAYERED,
    IMAGE_BINDING_LEVEL,
    IMAGE_BINDING_NAME,
    IMPLEMENTATION_COLOR_READ_FORMAT,
    IMPLEMENTATION_COLOR_READ_TYPE,
    LAYER_PROVOKING_VERTEX,
    LINE_SMOOTH,
    LINE_SMOOTH_HINT,
    LINE_WIDTH,
    LOGIC_OP_MODE,
    MAJOR_VERSION,
    MAX_3D_TEXTURE_SIZE,
    MAX_ARRAY_TEXTURE_LAYERS,
    MAX_ATOMIC_COUNTER_BUFFER_BINDINGS,
    MAX_ATOMIC_COUNTER_BUFFER_SIZE,
    MAX_CLIP_DISTANCES,
    MAX_COLOR_ATTACHMENTS,
    MAX_COLOR_TEXTURE_SAMPLES,
    MAX_COMBINED_ATOMIC_COUNTERS,
    MAX_COMBINED_ATOMIC_COUNTER_BUFFERS,
    MAX_COMBINED_CLIP_AND_CULL_DISTANCES,
    MAX_COMBINED_COMPUTE_UNIFORM_COMPONENTS,
    MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS,
    MAX_COMBINED_GEOMETRY_UNIFORM_COMPONENTS,
    MAX_COMBINED_IMAGE_UNIFORMS,
    MAX_COMBINED_SHADER_OUTPUT_RESOURCES,
    MAX_COMBINED_SHADER_STORAGE_BLOCKS,
    MAX_COMBINED_TESS_CONTROL_UNIFORM_COMPONENTS,
    MAX_COMBINED_TESS_EVALUATION_UNIFORM_COMPONENTS,
    MAX_COMBINED_TEXTURE_IMAGE_UNITS,
    MAX_COMBINED_UNIFORM_BLOCKS,
    MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS,
    MAX_COMPUTE_ATOMIC_COUNTERS,
    MAX_COMPUTE_ATOMIC_COUNTER_BUFFERS,
    MAX_COMPUTE_IMAGE_UNIFORMS,
    MAX_COMPUTE_SHADER_STORAGE_BLOCKS,
    MAX_COMPUTE_SHARED_MEMORY_SIZE,
    MAX_COMPUTE_TEXTURE_IMAGE_UNITS,
    MAX_COMPUTE_UNIFORM_BLOCKS,
    MAX_COMPUTE_UNIFORM_COMPONENTS,
    MAX_COMPUTE_WORK_GROUP_COUNT,
    MAX_COMPUTE_WORK_GROUP_INVOCATIONS,
    MAX_COMPUTE_WORK_GROUP_SIZE,
    MAX_CUBE_MAP_TEXTURE_SIZE,
    MAX_CULL_DISTANCES,
    MAX_DEBUG_GROUP_STACK_DEPTH,
    MAX_DEBUG_LOGGED_MESSAGES,
    MAX_DEBUG_MESSAGE_LENGTH,
    MAX_DEPTH_TEXTURE_SAMPLES,
    MAX_DRAW_BUFFERS,
    MAX_DUAL_SOURCE_DRAW_BUFFERS,
    MAX_ELEMENTS_INDICES,
    MAX_ELEMENTS_VERTICES,
    MAX_ELEMENT_INDEX,
    MAX_FRAGMENT_ATOMIC_COUNTERS,
    MAX_FRAGMENT_ATOMIC_COUNTER_BUFFERS,
    MAX_FRAGMENT_IMAGE_UNIFORMS,
    MAX_FRAGMENT_INPUT_COMPONENTS,
    MAX_FRAGMENT_INTERPOLATION_OFFSET,
    MAX_FRAGMENT_SHADER_STORAGE_BLOCKS,
    MAX_FRAGMENT_UNIFORM_BLOCKS,
    MAX_FRAGMENT_UNIFORM_COMPONENTS,
    MAX_FRAGMENT_UNIFORM_VECTORS,
    MAX_FRAMEBUFFER_HEIGHT,
    MAX_FRAMEBUFFER_LAYERS,
    MAX_FRAMEBUFFER_SAMPLES,
    MAX_FRAMEBUFFER_WIDTH,
    MAX_GEOMETRY_ATOMIC_COUNTERS,
    MAX_GEOMETRY_ATOMIC_COUNTER_BUFFERS,
    MAX_GEOMETRY_IMAGE_UNIFORMS,
    MAX_GEOMETRY_INPUT_COMPONENTS,
    MAX_GEOMETRY_OUTPUT_COMPONENTS,
    MAX_GEOMETRY_OUTPUT_VERTICES,
    MAX_GEOMETRY_SHADER_INVOCATIONS,
    MAX_GEOMETRY_SHADER_STORAGE_BLOCKS,
    MAX_GEOMETRY_TEXTURE_IMAGE_UNITS,
    MAX_GEOMETRY_TOTAL_OUTPUT_COMPONENTS,
    MAX_GEOMETRY_UNIFORM_BLOCKS,
    MAX_GEOMETRY_UNIFORM_COMPONENTS,
    MAX_IMAGE_SAMPLES,
    MAX_IMAGE_UNITS,
    MAX_INTEGER_SAMPLES,
    MAX_LABEL_LENGTH,
    MAX_PATCH_VERTICES,
    MAX_PROGRAM_TEXEL_OFFSET,
    MAX_PROGRAM_TEXTURE_GATHER_OFFSET,
    MAX_RECTANGLE_TEXTURE_SIZE,
    MAX_RENDERBUFFER_SIZE,
    MAX_SAMPLES,
    MAX_SAMPLE_MASK_WORDS,
    MAX_SERVER_WAIT_TIMEOUT,
    MAX_SHADER_STORAGE_BLOCK_SIZE,
    MAX_SHADER_STORAGE_BUFFER_BINDINGS,
    MAX_SUBROUTINES,
    MAX_SUBROUTINE_UNIFORM_LOCATIONS,
    MAX_TESS_CONTROL_ATOMIC_COUNTERS,
    MAX_TESS_CONTROL_ATOMIC_COUNTER_BUFFERS,
    MAX_TESS_CONTROL_IMAGE_UNIFORMS,
    MAX_TESS_CONTROL_INPUT_COMPONENTS,
    MAX_TESS_CONTROL_OUTPUT_COMPONENTS,
    MAX_TESS_CONTROL_SHADER_STORAGE_BLOCKS,
    MAX_TESS_CONTROL_TEXTURE_IMAGE_UNITS,
    MAX_TESS_CONTROL_TOTAL_OUTPUT_COMPONENTS,
    MAX_TESS_CONTROL_UNIFORM_BLOCKS,
    MAX_TESS_CONTROL_UNIFORM_COMPONENTS,
    MAX_TESS_EVALUATION_ATOMIC_COUNTERS,
    MAX_TESS_EVALUATION_ATOMIC_COUNTER_BUFFERS,
    MAX_TESS_EVALUATION_IMAGE_UNIFORMS,
    MAX_TESS_EVALUATION_INPUT_COMPONENTS,
    MAX_TESS_EVALUATION_OUTPUT_COMPONENTS,
    MAX_TESS_EVALUATION_SHADER_STORAGE_BLOCKS,
    MAX_TESS_EVALUATION_TEXTURE_IMAGE_UNITS,
    MAX_TESS_EVALUATION_UNIFORM_BLOCKS,
    MAX_TESS_EVALUATION_UNIFORM_COMPONENTS,
    MAX_TESS_GEN_LEVEL,
    MAX_TESS_PATCH_COMPONENTS,
    MAX_TEXTURE_BUFFER_SIZE,
    MAX_TEXTURE_IMAGE_UNITS,
    MAX_TEXTURE_LOD_BIAS,
    MAX_TEXTURE_MAX_ANISOTROPY,
    MAX_TEXTURE_SIZE,
    MAX_TRANSFORM_FEEDBACK_BUFFERS,
    MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS,
    MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS,
    MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS,
    MAX_UNIFORM_BLOCK_SIZE,
    MAX_UNIFORM_BUFFER_BINDINGS,
    MAX_UNIFORM_LOCATIONS,
    MAX_VARYING_COMPONENTS,
    MAX_VARYING_VECTORS,
    MAX_VERTEX_ATOMIC_COUNTERS,
    MAX_VERTEX_ATOMIC_COUNTER_BUFFERS,
    MAX_VERTEX_ATTRIBS,
    MAX_VERTEX_ATTRIB_BINDINGS,
    MAX_VERTEX_ATTRIB_RELATIVE_OFFSET,
    MAX_VERTEX_ATTRIB_STRIDE,
    MAX_VERTEX_IMAGE_UNIFORMS,
    MAX_VERTEX_OUTPUT_COMPONENTS,
    MAX_VERTEX_SHADER_STORAGE_BLOCKS,
    MAX_VERTEX_STREAMS,
    MAX_VERTEX_TEXTURE_IMAGE_UNITS,
    MAX_VERTEX_UNIFORM_BLOCKS,
    MAX_VERTEX_UNIFORM_COMPONENTS,
    MAX_VERTEX_UNIFORM_VECTORS,
    MAX_VIEWPORTS,
    MAX_VIEWPORT_DIMS,
    MINOR_VERSION,
    MIN_FRAGMENT_INTERPOLATION_OFFSET,
    MIN_MAP_BUFFER_ALIGNMENT,
    MIN_PROGRAM_TEXEL_OFFSET,
    MIN_PROGRAM_TEXTURE_GATHER_OFFSET,
    MIN_SAMPLE_SHADING_VALUE,
    MULTISAMPLE,
    NUM_COMPRESSED_TEXTURE_FORMATS,
    NUM_EXTENSIONS,
    NUM_PROGRAM_BINARY_FORMATS,
    NUM_SHADER_BINARY_FORMATS,
    NUM_SHADING_LANGUAGE_VERSIONS,
    NUM_SPIR_V_EXTENSIONS,
    PACK_ALIGNMENT,
    PACK_COMPRESSED_BLOCK_DEPTH,
    PACK_COMPRESSED_BLOCK_HEIGHT,
    PACK_COMPRESSED_BLOCK_SIZE,
    PACK_COMPRESSED_BLOCK_WIDTH,
    PACK_IMAGE_HEIGHT,
    PACK_LSB_FIRST,
    PACK_ROW_LENGTH,
    PACK_SKIP_IMAGES,
    PACK_SKIP_PIXELS,
    PACK_SKIP_ROWS,
    PACK_SWAP_BYTES,
    PARAMETER_BUFFER_BINDING,
    PATCH_DEFAULT_INNER_LEVEL,
    PATCH_DEFAULT_OUTER_LEVEL,
    PATCH_VERTICES,
    PIXEL_PACK_BUFFER_BINDING,
    PIXEL_UNPACK_BUFFER_BINDING,
    POINT_FADE_THRESHOLD_SIZE,
    POINT_SIZE,
    POINT_SIZE_GRANULARITY,
    POINT_SIZE_RANGE,
    POINT_SPRITE_COORD_ORIGIN,
    POLYGON_MODE,
    POLYGON_OFFSET_CLAMP,
    POLYGON_OFFSET_FACTOR,
    POLYGON_OFFSET_FILL,
    POLYGON_OFFSET_LINE,
    POLYGON_OFFSET_POINT,
    POLYGON_OFFSET_UNITS,
    POLYGON_SMOOTH,
    POLYGON_SMOOTH_HINT,
    PRIMITIVE_RESTART,
    PRIMITIVE_RESTART_FIXED_INDEX,
    PRIMITIVE_RESTART_FOR_PATCHES_SUPPORTED,
    PRIMITIVE_RESTART_INDEX,
    PROGRAM_BINARY_FORMATS,
    PROGRAM_PIPELINE_BINDING,
    PROGRAM_POINT_SIZE,
    PROVOKING_VERTEX,
    RASTERIZER_DISCARD,
    READ_BUFFER,
    READ_FRAMEBUFFER_BINDING,
    RED_BITS,
    RENDERBUFFER_BINDING,
    RENDERER,
    RESET_NOTIFICATION_STRATEGY,
    SAMPLER_BINDING,
    SAMPLES,
    SAMPLE_ALPHA_TO_COVERAGE,
    SAMPLE_ALPHA_TO_ONE,
    SAMPLE_BUFFERS,
    SAMPLE_COVERAGE,
    SAMPLE_COVERAGE_INVERT,
    SAMPLE_COVERAGE_VALUE,
    SAMPLE_MASK,
    SAMPLE_MASK_VALUE,
    SAMPLE_SHADING,
    SCISSOR_BOX,
    SCISSOR_TEST,
    SHADER_BINARY_FORMATS,
    SHADER_COMPILER,
    SHADER_STORAGE_BUFFER_BINDING,
    SHADER_STORAGE_BUFFER_OFFSET_ALIGNMENT,
    SHADER_STORAGE_BUFFER_SIZE,
    SHADER_STORAGE_BUFFER_START,
    SHADING_LANGUAGE_VERSION,
    SMOOTH_LINE_WIDTH_GRANULARITY,
    SMOOTH_LINE_WIDTH_RANGE,
    STENCIL_BACK_FAIL,
    STENCIL_BACK_FUNC,
    STENCIL_BACK_PASS_DEPTH_FAIL,
    STENCIL_BACK_PASS_DEPTH_PASS,
    STENCIL_BACK_REF,
    STENCIL_BACK_VALUE_MASK,
    STENCIL_BACK_WRITEMASK,
    STENCIL_BITS,
    STENCIL_CLEAR_VALUE,
    STENCIL_FAIL,
    STENCIL_FUNC,
    STENCIL_PASS_DEPTH_FAIL,
    STENCIL_PASS_DEPTH_PASS,
    STENCIL_REF,
    STENCIL_TEST,
    STENCIL_VALUE_MASK,
    STENCIL_WRITEMASK,
    STEREO,
    SUBPIXEL_BITS,
    TEXTURE_BINDING_1D,
    TEXTURE_BINDING_1D_ARRAY,
    TEXTURE_BINDING_2D,
    TEXTURE_BINDING_2D_ARRAY,
    TEXTURE_BINDING_2D_MULTISAMPLE,
    TEXTURE_BINDING_2D_MULTISAMPLE_ARRAY,
    TEXTURE_BINDING_3D,
    TEXTURE_BINDING_BUFFER,
    TEXTURE_BINDING_CUBE_MAP,
    TEXTURE_BINDING_CUBE_MAP_ARRAY,
    TEXTURE_BINDING_RECTANGLE,
    TEXTURE_BUFFER_BINDING,
    TEXTURE_BUFFER_OFFSET_ALIGNMENT,
    TEXTURE_COMPRESSION_HINT,
    TEXTURE_CUBE_MAP_SEAMLESS,
    TIMESTAMP,
    TRANSFORM_FEEDBACK_ACTIVE,
    TRANSFORM_FEEDBACK_BINDING,
    TRANSFORM_FEEDBACK_BUFFER_BINDING,
    TRANSFORM_FEEDBACK_BUFFER_SIZE,
    TRANSFORM_FEEDBACK_BUFFER_START,
    TRANSFORM_FEEDBACK_PAUSED,
    UNIFORM_BUFFER_BINDING,
    UNIFORM_BUFFER_OFFSET_ALIGNMENT,
    UNIFORM_BUFFER_SIZE,
    UNIFORM_BUFFER_START,
    UNPACK_ALIGNMENT,
    UNPACK_COMPRESSED_BLOCK_DEPTH,
    UNPACK_COMPRESSED_BLOCK_HEIGHT,
    UNPACK_COMPRESSED_BLOCK_SIZE,
    UNPACK_COMPRESSED_BLOCK_WIDTH,
    UNPACK_IMAGE_HEIGHT,
    UNPACK_LSB_FIRST,
    UNPACK_ROW_LENGTH,
    UNPACK_SKIP_IMAGES,
    UNPACK_SKIP_PIXELS,
    UNPACK_SKIP_ROWS,
    UNPACK_SWAP_BYTES,
    VENDOR,
    VERSION,
    VERTEX_ARRAY_BINDING,
    VERTEX_BINDING_BUFFER,
    VERTEX_BINDING_DIVISOR,
    VERTEX_BINDING_OFFSET,
    VERTEX_BINDING_STRIDE,
    VIEWPORT,
    VIEWPORT_BOUNDS_RANGE,
    VIEWPORT_INDEX_PROVOKING_VERTEX,
    VIEWPORT_SUBPIXEL_BITS,
} from "./generated/enums.js";
import { LIB } from "./generated/lib.js";

/**
 * The value {@link getParameter} returns for each name it reads.
 *
 * A name WebGL 2 reads returns the type WebGL returns, except that 64-bit values are `bigint` and object bindings
 * are the object's name, 0 when none is bound. Other names follow the type the OpenGL 4.6 and OpenGL ES 3.2 state
 * tables give them.
 */
type ParameterValues = Record<
    | typeof BLEND
    | typeof CLIP_DISTANCE0
    | typeof CLIP_DISTANCE1
    | typeof CLIP_DISTANCE2
    | typeof CLIP_DISTANCE3
    | typeof CLIP_DISTANCE4
    | typeof CLIP_DISTANCE5
    | typeof CLIP_DISTANCE6
    | typeof CLIP_DISTANCE7
    | typeof COLOR_LOGIC_OP
    | typeof CULL_FACE
    | typeof DEBUG_OUTPUT
    | typeof DEBUG_OUTPUT_SYNCHRONOUS
    | typeof DEPTH_CLAMP
    | typeof DEPTH_TEST
    | typeof DEPTH_WRITEMASK
    | typeof DITHER
    | typeof DOUBLEBUFFER
    | typeof FRAMEBUFFER_SRGB
    | typeof LINE_SMOOTH
    | typeof MULTISAMPLE
    | typeof PACK_LSB_FIRST
    | typeof PACK_SWAP_BYTES
    | typeof POLYGON_OFFSET_FILL
    | typeof POLYGON_OFFSET_LINE
    | typeof POLYGON_OFFSET_POINT
    | typeof POLYGON_SMOOTH
    | typeof PRIMITIVE_RESTART
    | typeof PRIMITIVE_RESTART_FIXED_INDEX
    | typeof PRIMITIVE_RESTART_FOR_PATCHES_SUPPORTED
    | typeof PROGRAM_POINT_SIZE
    | typeof RASTERIZER_DISCARD
    | typeof SAMPLE_ALPHA_TO_COVERAGE
    | typeof SAMPLE_ALPHA_TO_ONE
    | typeof SAMPLE_COVERAGE
    | typeof SAMPLE_COVERAGE_INVERT
    | typeof SAMPLE_MASK
    | typeof SAMPLE_SHADING
    | typeof SCISSOR_TEST
    | typeof SHADER_COMPILER
    | typeof STENCIL_TEST
    | typeof STEREO
    | typeof TEXTURE_CUBE_MAP_SEAMLESS
    | typeof TRANSFORM_FEEDBACK_ACTIVE
    | typeof TRANSFORM_FEEDBACK_PAUSED
    | typeof UNPACK_LSB_FIRST
    | typeof UNPACK_SWAP_BYTES,
    boolean
> &
    Record<
        | typeof ACTIVE_TEXTURE
        | typeof ALPHA_BITS
        | typeof ARRAY_BUFFER_BINDING
        | typeof ATOMIC_COUNTER_BUFFER_BINDING
        | typeof BLEND_DST_ALPHA
        | typeof BLEND_DST_RGB
        | typeof BLEND_EQUATION_ALPHA
        | typeof BLEND_EQUATION_RGB
        | typeof BLEND_SRC_ALPHA
        | typeof BLEND_SRC_RGB
        | typeof BLUE_BITS
        | typeof CLAMP_READ_COLOR
        | typeof CLIP_DEPTH_MODE
        | typeof CLIP_ORIGIN
        | typeof CONTEXT_FLAGS
        | typeof CONTEXT_PROFILE_MASK
        | typeof COPY_READ_BUFFER_BINDING
        | typeof COPY_WRITE_BUFFER_BINDING
        | typeof CULL_FACE_MODE
        | typeof CURRENT_PROGRAM
        | typeof DEBUG_GROUP_STACK_DEPTH
        | typeof DEBUG_LOGGED_MESSAGES
        | typeof DEBUG_NEXT_LOGGED_MESSAGE_LENGTH
        | typeof DEPTH_BITS
        | typeof DEPTH_CLEAR_VALUE
        | typeof DEPTH_FUNC
        | typeof DISPATCH_INDIRECT_BUFFER_BINDING
        | typeof DRAW_BUFFER
        | typeof DRAW_BUFFER0
        | typeof DRAW_BUFFER1
        | typeof DRAW_BUFFER10
        | typeof DRAW_BUFFER11
        | typeof DRAW_BUFFER12
        | typeof DRAW_BUFFER13
        | typeof DRAW_BUFFER14
        | typeof DRAW_BUFFER15
        | typeof DRAW_BUFFER2
        | typeof DRAW_BUFFER3
        | typeof DRAW_BUFFER4
        | typeof DRAW_BUFFER5
        | typeof DRAW_BUFFER6
        | typeof DRAW_BUFFER7
        | typeof DRAW_BUFFER8
        | typeof DRAW_BUFFER9
        | typeof DRAW_INDIRECT_BUFFER_BINDING
        | typeof ELEMENT_ARRAY_BUFFER_BINDING
        | typeof FRAGMENT_INTERPOLATION_OFFSET_BITS
        | typeof FRAGMENT_SHADER_DERIVATIVE_HINT
        | typeof FRAMEBUFFER_BINDING
        | typeof FRONT_FACE
        | typeof GENERATE_MIPMAP_HINT
        | typeof GREEN_BITS
        | typeof IMPLEMENTATION_COLOR_READ_FORMAT
        | typeof IMPLEMENTATION_COLOR_READ_TYPE
        | typeof LAYER_PROVOKING_VERTEX
        | typeof LINE_SMOOTH_HINT
        | typeof LINE_WIDTH
        | typeof LOGIC_OP_MODE
        | typeof MAJOR_VERSION
        | typeof MAX_3D_TEXTURE_SIZE
        | typeof MAX_ARRAY_TEXTURE_LAYERS
        | typeof MAX_ATOMIC_COUNTER_BUFFER_BINDINGS
        | typeof MAX_ATOMIC_COUNTER_BUFFER_SIZE
        | typeof MAX_CLIP_DISTANCES
        | typeof MAX_COLOR_ATTACHMENTS
        | typeof MAX_COLOR_TEXTURE_SAMPLES
        | typeof MAX_COMBINED_ATOMIC_COUNTERS
        | typeof MAX_COMBINED_ATOMIC_COUNTER_BUFFERS
        | typeof MAX_COMBINED_CLIP_AND_CULL_DISTANCES
        | typeof MAX_COMBINED_COMPUTE_UNIFORM_COMPONENTS
        | typeof MAX_COMBINED_GEOMETRY_UNIFORM_COMPONENTS
        | typeof MAX_COMBINED_IMAGE_UNIFORMS
        | typeof MAX_COMBINED_SHADER_OUTPUT_RESOURCES
        | typeof MAX_COMBINED_SHADER_STORAGE_BLOCKS
        | typeof MAX_COMBINED_TESS_CONTROL_UNIFORM_COMPONENTS
        | typeof MAX_COMBINED_TESS_EVALUATION_UNIFORM_COMPONENTS
        | typeof MAX_COMBINED_TEXTURE_IMAGE_UNITS
        | typeof MAX_COMBINED_UNIFORM_BLOCKS
        | typeof MAX_COMPUTE_ATOMIC_COUNTERS
        | typeof MAX_COMPUTE_ATOMIC_COUNTER_BUFFERS
        | typeof MAX_COMPUTE_IMAGE_UNIFORMS
        | typeof MAX_COMPUTE_SHADER_STORAGE_BLOCKS
        | typeof MAX_COMPUTE_SHARED_MEMORY_SIZE
        | typeof MAX_COMPUTE_TEXTURE_IMAGE_UNITS
        | typeof MAX_COMPUTE_UNIFORM_BLOCKS
        | typeof MAX_COMPUTE_UNIFORM_COMPONENTS
        | typeof MAX_COMPUTE_WORK_GROUP_INVOCATIONS
        | typeof MAX_CUBE_MAP_TEXTURE_SIZE
        | typeof MAX_CULL_DISTANCES
        | typeof MAX_DEBUG_GROUP_STACK_DEPTH
        | typeof MAX_DEBUG_LOGGED_MESSAGES
        | typeof MAX_DEBUG_MESSAGE_LENGTH
        | typeof MAX_DEPTH_TEXTURE_SAMPLES
        | typeof MAX_DRAW_BUFFERS
        | typeof MAX_DUAL_SOURCE_DRAW_BUFFERS
        | typeof MAX_ELEMENTS_INDICES
        | typeof MAX_ELEMENTS_VERTICES
        | typeof MAX_FRAGMENT_ATOMIC_COUNTERS
        | typeof MAX_FRAGMENT_ATOMIC_COUNTER_BUFFERS
        | typeof MAX_FRAGMENT_IMAGE_UNIFORMS
        | typeof MAX_FRAGMENT_INPUT_COMPONENTS
        | typeof MAX_FRAGMENT_INTERPOLATION_OFFSET
        | typeof MAX_FRAGMENT_SHADER_STORAGE_BLOCKS
        | typeof MAX_FRAGMENT_UNIFORM_BLOCKS
        | typeof MAX_FRAGMENT_UNIFORM_COMPONENTS
        | typeof MAX_FRAGMENT_UNIFORM_VECTORS
        | typeof MAX_FRAMEBUFFER_HEIGHT
        | typeof MAX_FRAMEBUFFER_LAYERS
        | typeof MAX_FRAMEBUFFER_SAMPLES
        | typeof MAX_FRAMEBUFFER_WIDTH
        | typeof MAX_GEOMETRY_ATOMIC_COUNTERS
        | typeof MAX_GEOMETRY_ATOMIC_COUNTER_BUFFERS
        | typeof MAX_GEOMETRY_IMAGE_UNIFORMS
        | typeof MAX_GEOMETRY_INPUT_COMPONENTS
        | typeof MAX_GEOMETRY_OUTPUT_COMPONENTS
        | typeof MAX_GEOMETRY_OUTPUT_VERTICES
        | typeof MAX_GEOMETRY_SHADER_INVOCATIONS
        | typeof MAX_GEOMETRY_SHADER_STORAGE_BLOCKS
        | typeof MAX_GEOMETRY_TEXTURE_IMAGE_UNITS
        | typeof MAX_GEOMETRY_TOTAL_OUTPUT_COMPONENTS
        | typeof MAX_GEOMETRY_UNIFORM_BLOCKS
        | typeof MAX_GEOMETRY_UNIFORM_COMPONENTS
        | typeof MAX_IMAGE_SAMPLES
        | typeof MAX_IMAGE_UNITS
        | typeof MAX_INTEGER_SAMPLES
        | typeof MAX_LABEL_LENGTH
        | typeof MAX_PATCH_VERTICES
        | typeof MAX_PROGRAM_TEXEL_OFFSET
        | typeof MAX_PROGRAM_TEXTURE_GATHER_OFFSET
        | typeof MAX_RECTANGLE_TEXTURE_SIZE
        | typeof MAX_RENDERBUFFER_SIZE
        | typeof MAX_SAMPLES
        | typeof MAX_SAMPLE_MASK_WORDS
        | typeof MAX_SHADER_STORAGE_BUFFER_BINDINGS
        | typeof MAX_SUBROUTINES
        | typeof MAX_SUBROUTINE_UNIFORM_LOCATIONS
        | typeof MAX_TESS_CONTROL_ATOMIC_COUNTERS
        | typeof MAX_TESS_CONTROL_ATOMIC_COUNTER_BUFFERS
        | typeof MAX_TESS_CONTROL_IMAGE_UNIFORMS
        | typeof MAX_TESS_CONTROL_INPUT_COMPONENTS
        | typeof MAX_TESS_CONTROL_OUTPUT_COMPONENTS
        | typeof MAX_TESS_CONTROL_SHADER_STORAGE_BLOCKS
        | typeof MAX_TESS_CONTROL_TEXTURE_IMAGE_UNITS
        | typeof MAX_TESS_CONTROL_TOTAL_OUTPUT_COMPONENTS
        | typeof MAX_TESS_CONTROL_UNIFORM_BLOCKS
        | typeof MAX_TESS_CONTROL_UNIFORM_COMPONENTS
        | typeof MAX_TESS_EVALUATION_ATOMIC_COUNTERS
        | typeof MAX_TESS_EVALUATION_ATOMIC_COUNTER_BUFFERS
        | typeof MAX_TESS_EVALUATION_IMAGE_UNIFORMS
        | typeof MAX_TESS_EVALUATION_INPUT_COMPONENTS
        | typeof MAX_TESS_EVALUATION_OUTPUT_COMPONENTS
        | typeof MAX_TESS_EVALUATION_SHADER_STORAGE_BLOCKS
        | typeof MAX_TESS_EVALUATION_TEXTURE_IMAGE_UNITS
        | typeof MAX_TESS_EVALUATION_UNIFORM_BLOCKS
        | typeof MAX_TESS_EVALUATION_UNIFORM_COMPONENTS
        | typeof MAX_TESS_GEN_LEVEL
        | typeof MAX_TESS_PATCH_COMPONENTS
        | typeof MAX_TEXTURE_BUFFER_SIZE
        | typeof MAX_TEXTURE_IMAGE_UNITS
        | typeof MAX_TEXTURE_LOD_BIAS
        | typeof MAX_TEXTURE_MAX_ANISOTROPY
        | typeof MAX_TEXTURE_SIZE
        | typeof MAX_TRANSFORM_FEEDBACK_BUFFERS
        | typeof MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS
        | typeof MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS
        | typeof MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS
        | typeof MAX_UNIFORM_BUFFER_BINDINGS
        | typeof MAX_UNIFORM_LOCATIONS
        | typeof MAX_VARYING_COMPONENTS
        | typeof MAX_VARYING_VECTORS
        | typeof MAX_VERTEX_ATOMIC_COUNTERS
        | typeof MAX_VERTEX_ATOMIC_COUNTER_BUFFERS
        | typeof MAX_VERTEX_ATTRIBS
        | typeof MAX_VERTEX_ATTRIB_BINDINGS
        | typeof MAX_VERTEX_ATTRIB_RELATIVE_OFFSET
        | typeof MAX_VERTEX_ATTRIB_STRIDE
        | typeof MAX_VERTEX_IMAGE_UNIFORMS
        | typeof MAX_VERTEX_OUTPUT_COMPONENTS
        | typeof MAX_VERTEX_SHADER_STORAGE_BLOCKS
        | typeof MAX_VERTEX_STREAMS
        | typeof MAX_VERTEX_TEXTURE_IMAGE_UNITS
        | typeof MAX_VERTEX_UNIFORM_BLOCKS
        | typeof MAX_VERTEX_UNIFORM_COMPONENTS
        | typeof MAX_VERTEX_UNIFORM_VECTORS
        | typeof MAX_VIEWPORTS
        | typeof MINOR_VERSION
        | typeof MIN_FRAGMENT_INTERPOLATION_OFFSET
        | typeof MIN_MAP_BUFFER_ALIGNMENT
        | typeof MIN_PROGRAM_TEXEL_OFFSET
        | typeof MIN_PROGRAM_TEXTURE_GATHER_OFFSET
        | typeof MIN_SAMPLE_SHADING_VALUE
        | typeof NUM_COMPRESSED_TEXTURE_FORMATS
        | typeof NUM_EXTENSIONS
        | typeof NUM_PROGRAM_BINARY_FORMATS
        | typeof NUM_SHADER_BINARY_FORMATS
        | typeof NUM_SHADING_LANGUAGE_VERSIONS
        | typeof NUM_SPIR_V_EXTENSIONS
        | typeof PACK_ALIGNMENT
        | typeof PACK_COMPRESSED_BLOCK_DEPTH
        | typeof PACK_COMPRESSED_BLOCK_HEIGHT
        | typeof PACK_COMPRESSED_BLOCK_SIZE
        | typeof PACK_COMPRESSED_BLOCK_WIDTH
        | typeof PACK_IMAGE_HEIGHT
        | typeof PACK_ROW_LENGTH
        | typeof PACK_SKIP_IMAGES
        | typeof PACK_SKIP_PIXELS
        | typeof PACK_SKIP_ROWS
        | typeof PARAMETER_BUFFER_BINDING
        | typeof PATCH_VERTICES
        | typeof PIXEL_PACK_BUFFER_BINDING
        | typeof PIXEL_UNPACK_BUFFER_BINDING
        | typeof POINT_FADE_THRESHOLD_SIZE
        | typeof POINT_SIZE
        | typeof POINT_SIZE_GRANULARITY
        | typeof POINT_SPRITE_COORD_ORIGIN
        | typeof POLYGON_MODE
        | typeof POLYGON_OFFSET_CLAMP
        | typeof POLYGON_OFFSET_FACTOR
        | typeof POLYGON_OFFSET_UNITS
        | typeof POLYGON_SMOOTH_HINT
        | typeof PRIMITIVE_RESTART_INDEX
        | typeof PROGRAM_PIPELINE_BINDING
        | typeof PROVOKING_VERTEX
        | typeof READ_BUFFER
        | typeof READ_FRAMEBUFFER_BINDING
        | typeof RED_BITS
        | typeof RENDERBUFFER_BINDING
        | typeof RESET_NOTIFICATION_STRATEGY
        | typeof SAMPLER_BINDING
        | typeof SAMPLES
        | typeof SAMPLE_BUFFERS
        | typeof SAMPLE_COVERAGE_VALUE
        | typeof SHADER_STORAGE_BUFFER_BINDING
        | typeof SHADER_STORAGE_BUFFER_OFFSET_ALIGNMENT
        | typeof SMOOTH_LINE_WIDTH_GRANULARITY
        | typeof STENCIL_BACK_FAIL
        | typeof STENCIL_BACK_FUNC
        | typeof STENCIL_BACK_PASS_DEPTH_FAIL
        | typeof STENCIL_BACK_PASS_DEPTH_PASS
        | typeof STENCIL_BACK_REF
        | typeof STENCIL_BACK_VALUE_MASK
        | typeof STENCIL_BACK_WRITEMASK
        | typeof STENCIL_BITS
        | typeof STENCIL_CLEAR_VALUE
        | typeof STENCIL_FAIL
        | typeof STENCIL_FUNC
        | typeof STENCIL_PASS_DEPTH_FAIL
        | typeof STENCIL_PASS_DEPTH_PASS
        | typeof STENCIL_REF
        | typeof STENCIL_VALUE_MASK
        | typeof STENCIL_WRITEMASK
        | typeof SUBPIXEL_BITS
        | typeof TEXTURE_BINDING_1D
        | typeof TEXTURE_BINDING_1D_ARRAY
        | typeof TEXTURE_BINDING_2D
        | typeof TEXTURE_BINDING_2D_ARRAY
        | typeof TEXTURE_BINDING_2D_MULTISAMPLE
        | typeof TEXTURE_BINDING_2D_MULTISAMPLE_ARRAY
        | typeof TEXTURE_BINDING_3D
        | typeof TEXTURE_BINDING_BUFFER
        | typeof TEXTURE_BINDING_CUBE_MAP
        | typeof TEXTURE_BINDING_CUBE_MAP_ARRAY
        | typeof TEXTURE_BINDING_RECTANGLE
        | typeof TEXTURE_BUFFER_BINDING
        | typeof TEXTURE_BUFFER_OFFSET_ALIGNMENT
        | typeof TEXTURE_COMPRESSION_HINT
        | typeof TRANSFORM_FEEDBACK_BINDING
        | typeof TRANSFORM_FEEDBACK_BUFFER_BINDING
        | typeof UNIFORM_BUFFER_BINDING
        | typeof UNIFORM_BUFFER_OFFSET_ALIGNMENT
        | typeof UNPACK_ALIGNMENT
        | typeof UNPACK_COMPRESSED_BLOCK_DEPTH
        | typeof UNPACK_COMPRESSED_BLOCK_HEIGHT
        | typeof UNPACK_COMPRESSED_BLOCK_SIZE
        | typeof UNPACK_COMPRESSED_BLOCK_WIDTH
        | typeof UNPACK_IMAGE_HEIGHT
        | typeof UNPACK_ROW_LENGTH
        | typeof UNPACK_SKIP_IMAGES
        | typeof UNPACK_SKIP_PIXELS
        | typeof UNPACK_SKIP_ROWS
        | typeof VERTEX_ARRAY_BINDING
        | typeof VIEWPORT_INDEX_PROVOKING_VERTEX
        | typeof VIEWPORT_SUBPIXEL_BITS,
        number
    > &
    Record<
        | typeof MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS
        | typeof MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS
        | typeof MAX_ELEMENT_INDEX
        | typeof MAX_SERVER_WAIT_TIMEOUT
        | typeof MAX_SHADER_STORAGE_BLOCK_SIZE
        | typeof MAX_UNIFORM_BLOCK_SIZE
        | typeof TIMESTAMP,
        bigint
    > &
    Record<typeof RENDERER | typeof SHADING_LANGUAGE_VERSION | typeof VENDOR | typeof VERSION, string> &
    Record<typeof COLOR_WRITEMASK, boolean[]> &
    Record<typeof MAX_VIEWPORT_DIMS | typeof SCISSOR_BOX | typeof VIEWPORT, Int32Array> &
    Record<
        | typeof ALIASED_LINE_WIDTH_RANGE
        | typeof ALIASED_POINT_SIZE_RANGE
        | typeof BLEND_COLOR
        | typeof COLOR_CLEAR_VALUE
        | typeof DEPTH_RANGE
        | typeof PATCH_DEFAULT_INNER_LEVEL
        | typeof PATCH_DEFAULT_OUTER_LEVEL
        | typeof POINT_SIZE_RANGE
        | typeof SMOOTH_LINE_WIDTH_RANGE
        | typeof VIEWPORT_BOUNDS_RANGE,
        Float32Array
    > &
    Record<
        typeof COMPRESSED_TEXTURE_FORMATS | typeof PROGRAM_BINARY_FORMATS | typeof SHADER_BINARY_FORMATS,
        Uint32Array
    >;

/** The value {@link getIndexedParameter} returns for each name it reads. */
type IndexedParameterValues = Record<typeof BLEND | typeof IMAGE_BINDING_LAYERED | typeof SCISSOR_TEST, boolean> &
    Record<
        | typeof ATOMIC_COUNTER_BUFFER_BINDING
        | typeof ATOMIC_COUNTER_BUFFER_SIZE
        | typeof ATOMIC_COUNTER_BUFFER_START
        | typeof BLEND_DST_ALPHA
        | typeof BLEND_DST_RGB
        | typeof BLEND_EQUATION_ALPHA
        | typeof BLEND_EQUATION_RGB
        | typeof BLEND_SRC_ALPHA
        | typeof BLEND_SRC_RGB
        | typeof IMAGE_BINDING_ACCESS
        | typeof IMAGE_BINDING_FORMAT
        | typeof IMAGE_BINDING_LAYER
        | typeof IMAGE_BINDING_LEVEL
        | typeof IMAGE_BINDING_NAME
        | typeof MAX_COMPUTE_WORK_GROUP_COUNT
        | typeof MAX_COMPUTE_WORK_GROUP_SIZE
        | typeof SAMPLE_MASK_VALUE
        | typeof SHADER_STORAGE_BUFFER_BINDING
        | typeof SHADER_STORAGE_BUFFER_SIZE
        | typeof SHADER_STORAGE_BUFFER_START
        | typeof TRANSFORM_FEEDBACK_BUFFER_BINDING
        | typeof TRANSFORM_FEEDBACK_BUFFER_SIZE
        | typeof TRANSFORM_FEEDBACK_BUFFER_START
        | typeof UNIFORM_BUFFER_BINDING
        | typeof UNIFORM_BUFFER_SIZE
        | typeof UNIFORM_BUFFER_START
        | typeof VERTEX_BINDING_BUFFER
        | typeof VERTEX_BINDING_DIVISOR
        | typeof VERTEX_BINDING_OFFSET
        | typeof VERTEX_BINDING_STRIDE,
        number
    > &
    Record<typeof COLOR_WRITEMASK, boolean[]> &
    Record<typeof SCISSOR_BOX, Int32Array> &
    Record<typeof DEPTH_RANGE | typeof VIEWPORT, Float32Array>;

/** A value {@link getParameter} returns. */
type ParameterValue = ParameterValues[keyof ParameterValues];
/** A value {@link getIndexedParameter} returns. */
type IndexedParameterValue = IndexedParameterValues[keyof IndexedParameterValues];
type Read<T> = (pname: GLenum) => T;
type ReadAt<T> = (pname: GLenum, index: GLuint) => T;

const MAX_STATE_VALUES = 16;

const glGetBooleanv = /* @__PURE__ */ t.fn(LIB, "glGetBooleanv", () => ({
    args: [{ type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetIntegerv = /* @__PURE__ */ t.fn(LIB, "glGetIntegerv", () => ({
    args: [{ type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetInteger64v = /* @__PURE__ */ t.fn(LIB, "glGetInteger64v", () => ({
    args: [{ type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetFloatv = /* @__PURE__ */ t.fn(LIB, "glGetFloatv", () => ({
    args: [{ type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetString = /* @__PURE__ */ t.fn(LIB, "glGetString", () => ({
    args: [{ type: t.uint32 }],
    returns: t.string("borrowed"),
}));

const glIsEnabledi = /* @__PURE__ */ t.fn(LIB, "glIsEnabledi", () => ({
    args: [{ type: t.uint32 }, { type: t.uint32 }],
    returns: t.uint8,
}));

const glGetBooleani_v = /* @__PURE__ */ t.fn(LIB, "glGetBooleani_v", () => ({
    args: [{ type: t.uint32 }, { type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetIntegeri_v = /* @__PURE__ */ t.fn(LIB, "glGetIntegeri_v", () => ({
    args: [{ type: t.uint32 }, { type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetInteger64i_v = /* @__PURE__ */ t.fn(LIB, "glGetInteger64i_v", () => ({
    args: [{ type: t.uint32 }, { type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const glGetFloati_v = /* @__PURE__ */ t.fn(LIB, "glGetFloati_v", () => ({
    args: [{ type: t.uint32 }, { type: t.uint32 }, { type: t.buffer }],
    returns: t.void,
}));

const booleanCells = new Uint8Array(MAX_STATE_VALUES);
const integerCells = new Int32Array(MAX_STATE_VALUES);
const int64Cells = new BigInt64Array(MAX_STATE_VALUES);
const floatCells = new Float32Array(MAX_STATE_VALUES);
let readers: ReadonlyMap<number, Read<ParameterValue>> | undefined;
let indexedReaders: ReadonlyMap<number, ReadAt<IndexedParameterValue>> | undefined;

const readBooleans = (count: number): boolean[] => Array.from(booleanCells.subarray(0, count), (value) => value !== 0);

const readBoolean: Read<boolean> = (pname) => {
    booleanCells.fill(0);
    glGetBooleanv(pname, booleanCells);

    return booleanCells[0] !== 0;
};

const booleans =
    (count: number): Read<boolean[]> =>
    (pname) => {
        booleanCells.fill(0);
        glGetBooleanv(pname, booleanCells);

        return readBooleans(count);
    };

const readInt64: Read<bigint> = (pname) => {
    int64Cells.fill(0n);
    glGetInteger64v(pname, int64Cells);

    return int64Cells[0] ?? 0n;
};

const readInteger: Read<number> = (pname) => Number(readInt64(pname));
const readUnsigned: Read<number> = (pname) => readInteger(pname) >>> 0;

const integers =
    (count: number): Read<Int32Array> =>
    (pname) => {
        integerCells.fill(0);
        glGetIntegerv(pname, integerCells);

        return integerCells.slice(0, count);
    };

const readFloat: Read<number> = (pname) => {
    floatCells.fill(0);
    glGetFloatv(pname, floatCells);

    return floatCells[0] ?? 0;
};

const floats =
    (count: number): Read<Float32Array> =>
    (pname) => {
        floatCells.fill(0);
        glGetFloatv(pname, floatCells);

        return floatCells.slice(0, count);
    };

const formats =
    (countName: GLenum): Read<Uint32Array> =>
    (pname) => {
        const list = new Uint32Array(readInteger(countName));

        if (list.length > 0) {
            glGetIntegerv(pname, list);
        }

        return list;
    };

const readString: Read<string> = (pname) => glGetString(pname) as string;
const readEnabledAt: ReadAt<boolean> = (pname, index) => glIsEnabledi(pname, index) !== 0;

const readBooleanAt: ReadAt<boolean> = (pname, index) => {
    booleanCells.fill(0);
    glGetBooleani_v(pname, index, booleanCells);

    return booleanCells[0] !== 0;
};

const booleansAt =
    (count: number): ReadAt<boolean[]> =>
    (pname, index) => {
        booleanCells.fill(0);
        glGetBooleani_v(pname, index, booleanCells);

        return readBooleans(count);
    };

const readIntegerAt: ReadAt<number> = (pname, index) => {
    int64Cells.fill(0n);
    glGetInteger64i_v(pname, index, int64Cells);

    return Number(int64Cells[0] ?? 0n);
};

const readUnsignedAt: ReadAt<number> = (pname, index) => readIntegerAt(pname, index) >>> 0;

const integersAt =
    (count: number): ReadAt<Int32Array> =>
    (pname, index) => {
        integerCells.fill(0);
        glGetIntegeri_v(pname, index, integerCells);

        return integerCells.slice(0, count);
    };

const floatsAt =
    (count: number): ReadAt<Float32Array> =>
    (pname, index) => {
        floatCells.fill(0);
        glGetFloati_v(pname, index, floatCells);

        return floatCells.slice(0, count);
    };

const parameterReaders = (): { [P in keyof ParameterValues]: Read<ParameterValues[P]> } => ({
    [ACTIVE_TEXTURE]: readInteger,
    [ALIASED_LINE_WIDTH_RANGE]: floats(2),
    [ALIASED_POINT_SIZE_RANGE]: floats(2),
    [ALPHA_BITS]: readInteger,
    [ARRAY_BUFFER_BINDING]: readInteger,
    [ATOMIC_COUNTER_BUFFER_BINDING]: readInteger,
    [BLEND]: readBoolean,
    [BLEND_COLOR]: floats(4),
    [BLEND_DST_ALPHA]: readInteger,
    [BLEND_DST_RGB]: readInteger,
    [BLEND_EQUATION_ALPHA]: readInteger,
    [BLEND_EQUATION_RGB]: readInteger,
    [BLEND_SRC_ALPHA]: readInteger,
    [BLEND_SRC_RGB]: readInteger,
    [BLUE_BITS]: readInteger,
    [CLAMP_READ_COLOR]: readInteger,
    [CLIP_DEPTH_MODE]: readInteger,
    [CLIP_DISTANCE0]: readBoolean,
    [CLIP_DISTANCE1]: readBoolean,
    [CLIP_DISTANCE2]: readBoolean,
    [CLIP_DISTANCE3]: readBoolean,
    [CLIP_DISTANCE4]: readBoolean,
    [CLIP_DISTANCE5]: readBoolean,
    [CLIP_DISTANCE6]: readBoolean,
    [CLIP_DISTANCE7]: readBoolean,
    [CLIP_ORIGIN]: readInteger,
    [COLOR_CLEAR_VALUE]: floats(4),
    [COLOR_LOGIC_OP]: readBoolean,
    [COLOR_WRITEMASK]: booleans(4),
    [COMPRESSED_TEXTURE_FORMATS]: formats(NUM_COMPRESSED_TEXTURE_FORMATS),
    [CONTEXT_FLAGS]: readInteger,
    [CONTEXT_PROFILE_MASK]: readInteger,
    [COPY_READ_BUFFER_BINDING]: readInteger,
    [COPY_WRITE_BUFFER_BINDING]: readInteger,
    [CULL_FACE]: readBoolean,
    [CULL_FACE_MODE]: readInteger,
    [CURRENT_PROGRAM]: readInteger,
    [DEBUG_GROUP_STACK_DEPTH]: readInteger,
    [DEBUG_LOGGED_MESSAGES]: readInteger,
    [DEBUG_NEXT_LOGGED_MESSAGE_LENGTH]: readInteger,
    [DEBUG_OUTPUT]: readBoolean,
    [DEBUG_OUTPUT_SYNCHRONOUS]: readBoolean,
    [DEPTH_BITS]: readInteger,
    [DEPTH_CLAMP]: readBoolean,
    [DEPTH_CLEAR_VALUE]: readFloat,
    [DEPTH_FUNC]: readInteger,
    [DEPTH_RANGE]: floats(2),
    [DEPTH_TEST]: readBoolean,
    [DEPTH_WRITEMASK]: readBoolean,
    [DISPATCH_INDIRECT_BUFFER_BINDING]: readInteger,
    [DITHER]: readBoolean,
    [DOUBLEBUFFER]: readBoolean,
    [DRAW_BUFFER]: readInteger,
    [DRAW_BUFFER0]: readInteger,
    [DRAW_BUFFER1]: readInteger,
    [DRAW_BUFFER10]: readInteger,
    [DRAW_BUFFER11]: readInteger,
    [DRAW_BUFFER12]: readInteger,
    [DRAW_BUFFER13]: readInteger,
    [DRAW_BUFFER14]: readInteger,
    [DRAW_BUFFER15]: readInteger,
    [DRAW_BUFFER2]: readInteger,
    [DRAW_BUFFER3]: readInteger,
    [DRAW_BUFFER4]: readInteger,
    [DRAW_BUFFER5]: readInteger,
    [DRAW_BUFFER6]: readInteger,
    [DRAW_BUFFER7]: readInteger,
    [DRAW_BUFFER8]: readInteger,
    [DRAW_BUFFER9]: readInteger,
    [DRAW_INDIRECT_BUFFER_BINDING]: readInteger,
    [ELEMENT_ARRAY_BUFFER_BINDING]: readInteger,
    [FRAGMENT_INTERPOLATION_OFFSET_BITS]: readInteger,
    [FRAGMENT_SHADER_DERIVATIVE_HINT]: readInteger,
    [FRAMEBUFFER_BINDING]: readInteger,
    [FRAMEBUFFER_SRGB]: readBoolean,
    [FRONT_FACE]: readInteger,
    [GENERATE_MIPMAP_HINT]: readInteger,
    [GREEN_BITS]: readInteger,
    [IMPLEMENTATION_COLOR_READ_FORMAT]: readInteger,
    [IMPLEMENTATION_COLOR_READ_TYPE]: readInteger,
    [LAYER_PROVOKING_VERTEX]: readInteger,
    [LINE_SMOOTH]: readBoolean,
    [LINE_SMOOTH_HINT]: readInteger,
    [LINE_WIDTH]: readFloat,
    [LOGIC_OP_MODE]: readInteger,
    [MAJOR_VERSION]: readInteger,
    [MAX_3D_TEXTURE_SIZE]: readInteger,
    [MAX_ARRAY_TEXTURE_LAYERS]: readInteger,
    [MAX_ATOMIC_COUNTER_BUFFER_BINDINGS]: readInteger,
    [MAX_ATOMIC_COUNTER_BUFFER_SIZE]: readInteger,
    [MAX_CLIP_DISTANCES]: readInteger,
    [MAX_COLOR_ATTACHMENTS]: readInteger,
    [MAX_COLOR_TEXTURE_SAMPLES]: readInteger,
    [MAX_COMBINED_ATOMIC_COUNTERS]: readInteger,
    [MAX_COMBINED_ATOMIC_COUNTER_BUFFERS]: readInteger,
    [MAX_COMBINED_CLIP_AND_CULL_DISTANCES]: readInteger,
    [MAX_COMBINED_COMPUTE_UNIFORM_COMPONENTS]: readInteger,
    [MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS]: readInt64,
    [MAX_COMBINED_GEOMETRY_UNIFORM_COMPONENTS]: readInteger,
    [MAX_COMBINED_IMAGE_UNIFORMS]: readInteger,
    [MAX_COMBINED_SHADER_OUTPUT_RESOURCES]: readInteger,
    [MAX_COMBINED_SHADER_STORAGE_BLOCKS]: readInteger,
    [MAX_COMBINED_TESS_CONTROL_UNIFORM_COMPONENTS]: readInteger,
    [MAX_COMBINED_TESS_EVALUATION_UNIFORM_COMPONENTS]: readInteger,
    [MAX_COMBINED_TEXTURE_IMAGE_UNITS]: readInteger,
    [MAX_COMBINED_UNIFORM_BLOCKS]: readInteger,
    [MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS]: readInt64,
    [MAX_COMPUTE_ATOMIC_COUNTERS]: readInteger,
    [MAX_COMPUTE_ATOMIC_COUNTER_BUFFERS]: readInteger,
    [MAX_COMPUTE_IMAGE_UNIFORMS]: readInteger,
    [MAX_COMPUTE_SHADER_STORAGE_BLOCKS]: readInteger,
    [MAX_COMPUTE_SHARED_MEMORY_SIZE]: readInteger,
    [MAX_COMPUTE_TEXTURE_IMAGE_UNITS]: readInteger,
    [MAX_COMPUTE_UNIFORM_BLOCKS]: readInteger,
    [MAX_COMPUTE_UNIFORM_COMPONENTS]: readInteger,
    [MAX_COMPUTE_WORK_GROUP_INVOCATIONS]: readInteger,
    [MAX_CUBE_MAP_TEXTURE_SIZE]: readInteger,
    [MAX_CULL_DISTANCES]: readInteger,
    [MAX_DEBUG_GROUP_STACK_DEPTH]: readInteger,
    [MAX_DEBUG_LOGGED_MESSAGES]: readInteger,
    [MAX_DEBUG_MESSAGE_LENGTH]: readInteger,
    [MAX_DEPTH_TEXTURE_SAMPLES]: readInteger,
    [MAX_DRAW_BUFFERS]: readInteger,
    [MAX_DUAL_SOURCE_DRAW_BUFFERS]: readInteger,
    [MAX_ELEMENTS_INDICES]: readInteger,
    [MAX_ELEMENTS_VERTICES]: readInteger,
    [MAX_ELEMENT_INDEX]: readInt64,
    [MAX_FRAGMENT_ATOMIC_COUNTERS]: readInteger,
    [MAX_FRAGMENT_ATOMIC_COUNTER_BUFFERS]: readInteger,
    [MAX_FRAGMENT_IMAGE_UNIFORMS]: readInteger,
    [MAX_FRAGMENT_INPUT_COMPONENTS]: readInteger,
    [MAX_FRAGMENT_INTERPOLATION_OFFSET]: readFloat,
    [MAX_FRAGMENT_SHADER_STORAGE_BLOCKS]: readInteger,
    [MAX_FRAGMENT_UNIFORM_BLOCKS]: readInteger,
    [MAX_FRAGMENT_UNIFORM_COMPONENTS]: readInteger,
    [MAX_FRAGMENT_UNIFORM_VECTORS]: readInteger,
    [MAX_FRAMEBUFFER_HEIGHT]: readInteger,
    [MAX_FRAMEBUFFER_LAYERS]: readInteger,
    [MAX_FRAMEBUFFER_SAMPLES]: readInteger,
    [MAX_FRAMEBUFFER_WIDTH]: readInteger,
    [MAX_GEOMETRY_ATOMIC_COUNTERS]: readInteger,
    [MAX_GEOMETRY_ATOMIC_COUNTER_BUFFERS]: readInteger,
    [MAX_GEOMETRY_IMAGE_UNIFORMS]: readInteger,
    [MAX_GEOMETRY_INPUT_COMPONENTS]: readInteger,
    [MAX_GEOMETRY_OUTPUT_COMPONENTS]: readInteger,
    [MAX_GEOMETRY_OUTPUT_VERTICES]: readInteger,
    [MAX_GEOMETRY_SHADER_INVOCATIONS]: readInteger,
    [MAX_GEOMETRY_SHADER_STORAGE_BLOCKS]: readInteger,
    [MAX_GEOMETRY_TEXTURE_IMAGE_UNITS]: readInteger,
    [MAX_GEOMETRY_TOTAL_OUTPUT_COMPONENTS]: readInteger,
    [MAX_GEOMETRY_UNIFORM_BLOCKS]: readInteger,
    [MAX_GEOMETRY_UNIFORM_COMPONENTS]: readInteger,
    [MAX_IMAGE_SAMPLES]: readInteger,
    [MAX_IMAGE_UNITS]: readInteger,
    [MAX_INTEGER_SAMPLES]: readInteger,
    [MAX_LABEL_LENGTH]: readInteger,
    [MAX_PATCH_VERTICES]: readInteger,
    [MAX_PROGRAM_TEXEL_OFFSET]: readInteger,
    [MAX_PROGRAM_TEXTURE_GATHER_OFFSET]: readInteger,
    [MAX_RECTANGLE_TEXTURE_SIZE]: readInteger,
    [MAX_RENDERBUFFER_SIZE]: readInteger,
    [MAX_SAMPLES]: readInteger,
    [MAX_SAMPLE_MASK_WORDS]: readInteger,
    [MAX_SERVER_WAIT_TIMEOUT]: readInt64,
    [MAX_SHADER_STORAGE_BLOCK_SIZE]: readInt64,
    [MAX_SHADER_STORAGE_BUFFER_BINDINGS]: readInteger,
    [MAX_SUBROUTINES]: readInteger,
    [MAX_SUBROUTINE_UNIFORM_LOCATIONS]: readInteger,
    [MAX_TESS_CONTROL_ATOMIC_COUNTERS]: readInteger,
    [MAX_TESS_CONTROL_ATOMIC_COUNTER_BUFFERS]: readInteger,
    [MAX_TESS_CONTROL_IMAGE_UNIFORMS]: readInteger,
    [MAX_TESS_CONTROL_INPUT_COMPONENTS]: readInteger,
    [MAX_TESS_CONTROL_OUTPUT_COMPONENTS]: readInteger,
    [MAX_TESS_CONTROL_SHADER_STORAGE_BLOCKS]: readInteger,
    [MAX_TESS_CONTROL_TEXTURE_IMAGE_UNITS]: readInteger,
    [MAX_TESS_CONTROL_TOTAL_OUTPUT_COMPONENTS]: readInteger,
    [MAX_TESS_CONTROL_UNIFORM_BLOCKS]: readInteger,
    [MAX_TESS_CONTROL_UNIFORM_COMPONENTS]: readInteger,
    [MAX_TESS_EVALUATION_ATOMIC_COUNTERS]: readInteger,
    [MAX_TESS_EVALUATION_ATOMIC_COUNTER_BUFFERS]: readInteger,
    [MAX_TESS_EVALUATION_IMAGE_UNIFORMS]: readInteger,
    [MAX_TESS_EVALUATION_INPUT_COMPONENTS]: readInteger,
    [MAX_TESS_EVALUATION_OUTPUT_COMPONENTS]: readInteger,
    [MAX_TESS_EVALUATION_SHADER_STORAGE_BLOCKS]: readInteger,
    [MAX_TESS_EVALUATION_TEXTURE_IMAGE_UNITS]: readInteger,
    [MAX_TESS_EVALUATION_UNIFORM_BLOCKS]: readInteger,
    [MAX_TESS_EVALUATION_UNIFORM_COMPONENTS]: readInteger,
    [MAX_TESS_GEN_LEVEL]: readInteger,
    [MAX_TESS_PATCH_COMPONENTS]: readInteger,
    [MAX_TEXTURE_BUFFER_SIZE]: readInteger,
    [MAX_TEXTURE_IMAGE_UNITS]: readInteger,
    [MAX_TEXTURE_LOD_BIAS]: readFloat,
    [MAX_TEXTURE_MAX_ANISOTROPY]: readFloat,
    [MAX_TEXTURE_SIZE]: readInteger,
    [MAX_TRANSFORM_FEEDBACK_BUFFERS]: readInteger,
    [MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS]: readInteger,
    [MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS]: readInteger,
    [MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS]: readInteger,
    [MAX_UNIFORM_BLOCK_SIZE]: readInt64,
    [MAX_UNIFORM_BUFFER_BINDINGS]: readInteger,
    [MAX_UNIFORM_LOCATIONS]: readInteger,
    [MAX_VARYING_COMPONENTS]: readInteger,
    [MAX_VARYING_VECTORS]: readInteger,
    [MAX_VERTEX_ATOMIC_COUNTERS]: readInteger,
    [MAX_VERTEX_ATOMIC_COUNTER_BUFFERS]: readInteger,
    [MAX_VERTEX_ATTRIBS]: readInteger,
    [MAX_VERTEX_ATTRIB_BINDINGS]: readInteger,
    [MAX_VERTEX_ATTRIB_RELATIVE_OFFSET]: readInteger,
    [MAX_VERTEX_ATTRIB_STRIDE]: readInteger,
    [MAX_VERTEX_IMAGE_UNIFORMS]: readInteger,
    [MAX_VERTEX_OUTPUT_COMPONENTS]: readInteger,
    [MAX_VERTEX_SHADER_STORAGE_BLOCKS]: readInteger,
    [MAX_VERTEX_STREAMS]: readInteger,
    [MAX_VERTEX_TEXTURE_IMAGE_UNITS]: readInteger,
    [MAX_VERTEX_UNIFORM_BLOCKS]: readInteger,
    [MAX_VERTEX_UNIFORM_COMPONENTS]: readInteger,
    [MAX_VERTEX_UNIFORM_VECTORS]: readInteger,
    [MAX_VIEWPORTS]: readInteger,
    [MAX_VIEWPORT_DIMS]: integers(2),
    [MINOR_VERSION]: readInteger,
    [MIN_FRAGMENT_INTERPOLATION_OFFSET]: readFloat,
    [MIN_MAP_BUFFER_ALIGNMENT]: readInteger,
    [MIN_PROGRAM_TEXEL_OFFSET]: readInteger,
    [MIN_PROGRAM_TEXTURE_GATHER_OFFSET]: readInteger,
    [MIN_SAMPLE_SHADING_VALUE]: readFloat,
    [MULTISAMPLE]: readBoolean,
    [NUM_COMPRESSED_TEXTURE_FORMATS]: readInteger,
    [NUM_EXTENSIONS]: readInteger,
    [NUM_PROGRAM_BINARY_FORMATS]: readInteger,
    [NUM_SHADER_BINARY_FORMATS]: readInteger,
    [NUM_SHADING_LANGUAGE_VERSIONS]: readInteger,
    [NUM_SPIR_V_EXTENSIONS]: readInteger,
    [PACK_ALIGNMENT]: readInteger,
    [PACK_COMPRESSED_BLOCK_DEPTH]: readInteger,
    [PACK_COMPRESSED_BLOCK_HEIGHT]: readInteger,
    [PACK_COMPRESSED_BLOCK_SIZE]: readInteger,
    [PACK_COMPRESSED_BLOCK_WIDTH]: readInteger,
    [PACK_IMAGE_HEIGHT]: readInteger,
    [PACK_LSB_FIRST]: readBoolean,
    [PACK_ROW_LENGTH]: readInteger,
    [PACK_SKIP_IMAGES]: readInteger,
    [PACK_SKIP_PIXELS]: readInteger,
    [PACK_SKIP_ROWS]: readInteger,
    [PACK_SWAP_BYTES]: readBoolean,
    [PARAMETER_BUFFER_BINDING]: readInteger,
    [PATCH_DEFAULT_INNER_LEVEL]: floats(2),
    [PATCH_DEFAULT_OUTER_LEVEL]: floats(4),
    [PATCH_VERTICES]: readInteger,
    [PIXEL_PACK_BUFFER_BINDING]: readInteger,
    [PIXEL_UNPACK_BUFFER_BINDING]: readInteger,
    [POINT_FADE_THRESHOLD_SIZE]: readFloat,
    [POINT_SIZE]: readFloat,
    [POINT_SIZE_GRANULARITY]: readFloat,
    [POINT_SIZE_RANGE]: floats(2),
    [POINT_SPRITE_COORD_ORIGIN]: readInteger,
    [POLYGON_MODE]: readInteger,
    [POLYGON_OFFSET_CLAMP]: readFloat,
    [POLYGON_OFFSET_FACTOR]: readFloat,
    [POLYGON_OFFSET_FILL]: readBoolean,
    [POLYGON_OFFSET_LINE]: readBoolean,
    [POLYGON_OFFSET_POINT]: readBoolean,
    [POLYGON_OFFSET_UNITS]: readFloat,
    [POLYGON_SMOOTH]: readBoolean,
    [POLYGON_SMOOTH_HINT]: readInteger,
    [PRIMITIVE_RESTART]: readBoolean,
    [PRIMITIVE_RESTART_FIXED_INDEX]: readBoolean,
    [PRIMITIVE_RESTART_FOR_PATCHES_SUPPORTED]: readBoolean,
    [PRIMITIVE_RESTART_INDEX]: readUnsigned,
    [PROGRAM_BINARY_FORMATS]: formats(NUM_PROGRAM_BINARY_FORMATS),
    [PROGRAM_PIPELINE_BINDING]: readInteger,
    [PROGRAM_POINT_SIZE]: readBoolean,
    [PROVOKING_VERTEX]: readInteger,
    [RASTERIZER_DISCARD]: readBoolean,
    [READ_BUFFER]: readInteger,
    [READ_FRAMEBUFFER_BINDING]: readInteger,
    [RED_BITS]: readInteger,
    [RENDERBUFFER_BINDING]: readInteger,
    [RENDERER]: readString,
    [RESET_NOTIFICATION_STRATEGY]: readInteger,
    [SAMPLER_BINDING]: readInteger,
    [SAMPLES]: readInteger,
    [SAMPLE_ALPHA_TO_COVERAGE]: readBoolean,
    [SAMPLE_ALPHA_TO_ONE]: readBoolean,
    [SAMPLE_BUFFERS]: readInteger,
    [SAMPLE_COVERAGE]: readBoolean,
    [SAMPLE_COVERAGE_INVERT]: readBoolean,
    [SAMPLE_COVERAGE_VALUE]: readFloat,
    [SAMPLE_MASK]: readBoolean,
    [SAMPLE_SHADING]: readBoolean,
    [SCISSOR_BOX]: integers(4),
    [SCISSOR_TEST]: readBoolean,
    [SHADER_BINARY_FORMATS]: formats(NUM_SHADER_BINARY_FORMATS),
    [SHADER_COMPILER]: readBoolean,
    [SHADER_STORAGE_BUFFER_BINDING]: readInteger,
    [SHADER_STORAGE_BUFFER_OFFSET_ALIGNMENT]: readInteger,
    [SHADING_LANGUAGE_VERSION]: readString,
    [SMOOTH_LINE_WIDTH_GRANULARITY]: readFloat,
    [SMOOTH_LINE_WIDTH_RANGE]: floats(2),
    [STENCIL_BACK_FAIL]: readInteger,
    [STENCIL_BACK_FUNC]: readInteger,
    [STENCIL_BACK_PASS_DEPTH_FAIL]: readInteger,
    [STENCIL_BACK_PASS_DEPTH_PASS]: readInteger,
    [STENCIL_BACK_REF]: readInteger,
    [STENCIL_BACK_VALUE_MASK]: readUnsigned,
    [STENCIL_BACK_WRITEMASK]: readUnsigned,
    [STENCIL_BITS]: readInteger,
    [STENCIL_CLEAR_VALUE]: readInteger,
    [STENCIL_FAIL]: readInteger,
    [STENCIL_FUNC]: readInteger,
    [STENCIL_PASS_DEPTH_FAIL]: readInteger,
    [STENCIL_PASS_DEPTH_PASS]: readInteger,
    [STENCIL_REF]: readInteger,
    [STENCIL_TEST]: readBoolean,
    [STENCIL_VALUE_MASK]: readUnsigned,
    [STENCIL_WRITEMASK]: readUnsigned,
    [STEREO]: readBoolean,
    [SUBPIXEL_BITS]: readInteger,
    [TEXTURE_BINDING_1D]: readInteger,
    [TEXTURE_BINDING_1D_ARRAY]: readInteger,
    [TEXTURE_BINDING_2D]: readInteger,
    [TEXTURE_BINDING_2D_ARRAY]: readInteger,
    [TEXTURE_BINDING_2D_MULTISAMPLE]: readInteger,
    [TEXTURE_BINDING_2D_MULTISAMPLE_ARRAY]: readInteger,
    [TEXTURE_BINDING_3D]: readInteger,
    [TEXTURE_BINDING_BUFFER]: readInteger,
    [TEXTURE_BINDING_CUBE_MAP]: readInteger,
    [TEXTURE_BINDING_CUBE_MAP_ARRAY]: readInteger,
    [TEXTURE_BINDING_RECTANGLE]: readInteger,
    [TEXTURE_BUFFER_BINDING]: readInteger,
    [TEXTURE_BUFFER_OFFSET_ALIGNMENT]: readInteger,
    [TEXTURE_COMPRESSION_HINT]: readInteger,
    [TEXTURE_CUBE_MAP_SEAMLESS]: readBoolean,
    [TIMESTAMP]: readInt64,
    [TRANSFORM_FEEDBACK_ACTIVE]: readBoolean,
    [TRANSFORM_FEEDBACK_BINDING]: readInteger,
    [TRANSFORM_FEEDBACK_BUFFER_BINDING]: readInteger,
    [TRANSFORM_FEEDBACK_PAUSED]: readBoolean,
    [UNIFORM_BUFFER_BINDING]: readInteger,
    [UNIFORM_BUFFER_OFFSET_ALIGNMENT]: readInteger,
    [UNPACK_ALIGNMENT]: readInteger,
    [UNPACK_COMPRESSED_BLOCK_DEPTH]: readInteger,
    [UNPACK_COMPRESSED_BLOCK_HEIGHT]: readInteger,
    [UNPACK_COMPRESSED_BLOCK_SIZE]: readInteger,
    [UNPACK_COMPRESSED_BLOCK_WIDTH]: readInteger,
    [UNPACK_IMAGE_HEIGHT]: readInteger,
    [UNPACK_LSB_FIRST]: readBoolean,
    [UNPACK_ROW_LENGTH]: readInteger,
    [UNPACK_SKIP_IMAGES]: readInteger,
    [UNPACK_SKIP_PIXELS]: readInteger,
    [UNPACK_SKIP_ROWS]: readInteger,
    [UNPACK_SWAP_BYTES]: readBoolean,
    [VENDOR]: readString,
    [VERSION]: readString,
    [VERTEX_ARRAY_BINDING]: readInteger,
    [VIEWPORT]: integers(4),
    [VIEWPORT_BOUNDS_RANGE]: floats(2),
    [VIEWPORT_INDEX_PROVOKING_VERTEX]: readInteger,
    [VIEWPORT_SUBPIXEL_BITS]: readInteger,
});

const indexedParameterReaders = (): { [P in keyof IndexedParameterValues]: ReadAt<IndexedParameterValues[P]> } => ({
    [ATOMIC_COUNTER_BUFFER_BINDING]: readIntegerAt,
    [ATOMIC_COUNTER_BUFFER_SIZE]: readIntegerAt,
    [ATOMIC_COUNTER_BUFFER_START]: readIntegerAt,
    [BLEND]: readEnabledAt,
    [BLEND_DST_ALPHA]: readIntegerAt,
    [BLEND_DST_RGB]: readIntegerAt,
    [BLEND_EQUATION_ALPHA]: readIntegerAt,
    [BLEND_EQUATION_RGB]: readIntegerAt,
    [BLEND_SRC_ALPHA]: readIntegerAt,
    [BLEND_SRC_RGB]: readIntegerAt,
    [COLOR_WRITEMASK]: booleansAt(4),
    [DEPTH_RANGE]: floatsAt(2),
    [IMAGE_BINDING_ACCESS]: readIntegerAt,
    [IMAGE_BINDING_FORMAT]: readIntegerAt,
    [IMAGE_BINDING_LAYER]: readIntegerAt,
    [IMAGE_BINDING_LAYERED]: readBooleanAt,
    [IMAGE_BINDING_LEVEL]: readIntegerAt,
    [IMAGE_BINDING_NAME]: readIntegerAt,
    [MAX_COMPUTE_WORK_GROUP_COUNT]: readIntegerAt,
    [MAX_COMPUTE_WORK_GROUP_SIZE]: readIntegerAt,
    [SAMPLE_MASK_VALUE]: readUnsignedAt,
    [SCISSOR_BOX]: integersAt(4),
    [SCISSOR_TEST]: readEnabledAt,
    [SHADER_STORAGE_BUFFER_BINDING]: readIntegerAt,
    [SHADER_STORAGE_BUFFER_SIZE]: readIntegerAt,
    [SHADER_STORAGE_BUFFER_START]: readIntegerAt,
    [TRANSFORM_FEEDBACK_BUFFER_BINDING]: readIntegerAt,
    [TRANSFORM_FEEDBACK_BUFFER_SIZE]: readIntegerAt,
    [TRANSFORM_FEEDBACK_BUFFER_START]: readIntegerAt,
    [UNIFORM_BUFFER_BINDING]: readIntegerAt,
    [UNIFORM_BUFFER_SIZE]: readIntegerAt,
    [UNIFORM_BUFFER_START]: readIntegerAt,
    [VERTEX_BINDING_BUFFER]: readIntegerAt,
    [VERTEX_BINDING_DIVISOR]: readIntegerAt,
    [VERTEX_BINDING_OFFSET]: readIntegerAt,
    [VERTEX_BINDING_STRIDE]: readIntegerAt,
    [VIEWPORT]: floatsAt(4),
});

/**
 * Reads a state value or implementation limit of the current context, as WebGL's `getParameter` does.
 *
 * {@link ParameterValues} lists the names it reads and the type each returns. A name the current context does not
 * support, such as an OpenGL-only name in an OpenGL ES context, records `INVALID_ENUM` for `getError()` and returns
 * zero values. The limits of `gl_PointSize`, for example, are `ALIASED_POINT_SIZE_RANGE` in an OpenGL ES context and
 * `POINT_SIZE_RANGE` in an OpenGL one.
 * @param pname The name of the state value or limit, such as `MAX_TEXTURE_SIZE`.
 * @returns The value, typed by the name.
 * @throws {RangeError} When `pname` is not a name listed in {@link ParameterValues}, or no GdkGLContext is current.
 */
function getParameter<P extends keyof ParameterValues>(pname: P): ParameterValues[P];
function getParameter(pname: GLenum): ParameterValue;
function getParameter(pname: GLenum): ParameterValue {
    readers ??= new Map(Object.entries(parameterReaders()).map(([name, read]) => [Number(name), read]));
    const read = readers.get(pname);

    if (read === undefined) {
        throw new RangeError(`getParameter does not read ${String(pname)}`);
    }

    requireCurrentContext("getParameter");

    return read(pname);
}

/**
 * Reads one element of an indexed state value or implementation limit of the current context, as WebGL 2's
 * `getIndexedParameter` does.
 *
 * {@link IndexedParameterValues} lists the names it reads and the type each returns. OpenGL checks `index` and
 * records `INVALID_VALUE` for `getError()`, returning zero values, when it is outside the range of `target`.
 * @param target The name of the indexed state value or limit, such as `UNIFORM_BUFFER_BINDING`.
 * @param index The index of the element to read.
 * @returns The value, typed by the name.
 * @throws {RangeError} When `target` is not a name listed in {@link IndexedParameterValues}, or no GdkGLContext is
 * current.
 */
function getIndexedParameter<P extends keyof IndexedParameterValues>(
    target: P,
    index: GLuint,
): IndexedParameterValues[P];
function getIndexedParameter(target: GLenum, index: GLuint): IndexedParameterValue;
function getIndexedParameter(target: GLenum, index: GLuint): IndexedParameterValue {
    indexedReaders ??= new Map(Object.entries(indexedParameterReaders()).map(([name, read]) => [Number(name), read]));
    const read = indexedReaders.get(target);

    if (read === undefined) {
        throw new RangeError(`getIndexedParameter does not read ${String(target)}`);
    }

    requireCurrentContext("getIndexedParameter");

    return read(target, index);
}

export {
    getParameter,
    getIndexedParameter,
    type ParameterValues,
    type IndexedParameterValues,
    type ParameterValue,
    type IndexedParameterValue,
};
