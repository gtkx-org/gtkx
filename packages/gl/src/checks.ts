import { Buffer } from "node:buffer";
import { types } from "node:util";
import {
    ALPHA,
    BGR,
    BGR_INTEGER,
    BGRA,
    BGRA_INTEGER,
    BLUE,
    BLUE_INTEGER,
    BYTE,
    DEPTH,
    DEPTH_COMPONENT,
    DEPTH_STENCIL,
    DEPTH_STENCIL_TEXTURE_MODE,
    FLOAT,
    FLOAT_32_UNSIGNED_INT_24_8_REV,
    GREEN,
    GREEN_INTEGER,
    HALF_FLOAT,
    INT,
    PACK_ALIGNMENT,
    PACK_ROW_LENGTH,
    PACK_SKIP_PIXELS,
    PACK_SKIP_ROWS,
    PATCH_DEFAULT_INNER_LEVEL,
    PATCH_DEFAULT_OUTER_LEVEL,
    PIXEL_PACK_BUFFER,
    PIXEL_PACK_BUFFER_BINDING,
    PIXEL_UNPACK_BUFFER,
    PIXEL_UNPACK_BUFFER_BINDING,
    POINT_FADE_THRESHOLD_SIZE,
    POINT_SPRITE_COORD_ORIGIN,
    RED,
    RED_INTEGER,
    RG,
    RG_INTEGER,
    RGB,
    RGB_INTEGER,
    RGBA,
    RGBA_INTEGER,
    SHORT,
    STENCIL,
    STENCIL_INDEX,
    TEXTURE_BASE_LEVEL,
    TEXTURE_BORDER_COLOR,
    TEXTURE_COMPARE_FUNC,
    TEXTURE_COMPARE_MODE,
    TEXTURE_LOD_BIAS,
    TEXTURE_MAG_FILTER,
    TEXTURE_MAX_ANISOTROPY,
    TEXTURE_MAX_LEVEL,
    TEXTURE_MAX_LOD,
    TEXTURE_MIN_FILTER,
    TEXTURE_MIN_LOD,
    TEXTURE_SWIZZLE_A,
    TEXTURE_SWIZZLE_B,
    TEXTURE_SWIZZLE_G,
    TEXTURE_SWIZZLE_R,
    TEXTURE_SWIZZLE_RGBA,
    TEXTURE_WRAP_R,
    TEXTURE_WRAP_S,
    TEXTURE_WRAP_T,
    UNPACK_ALIGNMENT,
    UNPACK_COMPRESSED_BLOCK_DEPTH,
    UNPACK_COMPRESSED_BLOCK_HEIGHT,
    UNPACK_COMPRESSED_BLOCK_SIZE,
    UNPACK_COMPRESSED_BLOCK_WIDTH,
    UNPACK_IMAGE_HEIGHT,
    UNPACK_ROW_LENGTH,
    UNPACK_SKIP_IMAGES,
    UNPACK_SKIP_PIXELS,
    UNPACK_SKIP_ROWS,
    UNSIGNED_BYTE,
    UNSIGNED_BYTE_2_3_3_REV,
    UNSIGNED_BYTE_3_3_2,
    UNSIGNED_INT,
    UNSIGNED_INT_10_10_10_2,
    UNSIGNED_INT_10F_11F_11F_REV,
    UNSIGNED_INT_2_10_10_10_REV,
    UNSIGNED_INT_24_8,
    UNSIGNED_INT_5_9_9_9_REV,
    UNSIGNED_INT_8_8_8_8,
    UNSIGNED_INT_8_8_8_8_REV,
    UNSIGNED_SHORT,
    UNSIGNED_SHORT_1_5_5_5_REV,
    UNSIGNED_SHORT_4_4_4_4,
    UNSIGNED_SHORT_4_4_4_4_REV,
    UNSIGNED_SHORT_5_5_5_1,
    UNSIGNED_SHORT_5_6_5,
    UNSIGNED_SHORT_5_6_5_REV,
} from "./generated/enums.js";
import { elementCount, isSharedView, readInteger, readSize, versionString, viewMemory } from "./state.js";

type PixelStore = {
    alignment: number;
    rowLength: number;
    imageHeight: number;
    skipPixels: number;
    skipRows: number;
    skipImages: number;
};

type ImageSize = {
    width: number;
    height: number;
    depth: number;
};

type ContextApi = "gl" | "gles2" | "gles3";
type PixelData = ArrayBufferView | number | null;

type PixelBuffer = {
    target: number;
    binding: number;
    name: string;
    viewRefusal: string;
    offsetRefusal: string;
};

const LUMINANCE = 0x19_09;
const LUMINANCE_ALPHA = 0x19_0a;
const HALF_FLOAT_OES = 0x8d_61;

const COMPONENTS: Map<number, number> = new Map([
    [RED, 1],
    [GREEN, 1],
    [BLUE, 1],
    [ALPHA, 1],
    [LUMINANCE, 1],
    [RED_INTEGER, 1],
    [GREEN_INTEGER, 1],
    [BLUE_INTEGER, 1],
    [DEPTH_COMPONENT, 1],
    [STENCIL_INDEX, 1],
    [RG, 2],
    [RG_INTEGER, 2],
    [LUMINANCE_ALPHA, 2],
    [DEPTH_STENCIL, 2],
    [RGB, 3],
    [BGR, 3],
    [RGB_INTEGER, 3],
    [BGR_INTEGER, 3],
    [RGBA, 4],
    [BGRA, 4],
    [RGBA_INTEGER, 4],
    [BGRA_INTEGER, 4],
]);

const COMPONENT_BYTES: Map<number, number> = new Map([
    [UNSIGNED_BYTE, 1],
    [BYTE, 1],
    [UNSIGNED_SHORT, 2],
    [SHORT, 2],
    [HALF_FLOAT, 2],
    [HALF_FLOAT_OES, 2],
    [UNSIGNED_INT, 4],
    [INT, 4],
    [FLOAT, 4],
]);

const PACKED_PIXEL_BYTES: Map<number, number> = new Map([
    [UNSIGNED_BYTE_3_3_2, 1],
    [UNSIGNED_BYTE_2_3_3_REV, 1],
    [UNSIGNED_SHORT_5_6_5, 2],
    [UNSIGNED_SHORT_5_6_5_REV, 2],
    [UNSIGNED_SHORT_4_4_4_4, 2],
    [UNSIGNED_SHORT_4_4_4_4_REV, 2],
    [UNSIGNED_SHORT_5_5_5_1, 2],
    [UNSIGNED_SHORT_1_5_5_5_REV, 2],
    [UNSIGNED_INT_8_8_8_8, 4],
    [UNSIGNED_INT_8_8_8_8_REV, 4],
    [UNSIGNED_INT_10_10_10_2, 4],
    [UNSIGNED_INT_2_10_10_10_REV, 4],
    [UNSIGNED_INT_24_8, 4],
    [UNSIGNED_INT_10F_11F_11F_REV, 4],
    [UNSIGNED_INT_5_9_9_9_REV, 4],
    [FLOAT_32_UNSIGNED_INT_24_8_REV, 8],
]);

const TEXTURE_PARAMETER_VALUES: Map<number, number> = new Map([
    [DEPTH_STENCIL_TEXTURE_MODE, 1],
    [TEXTURE_BASE_LEVEL, 1],
    [TEXTURE_COMPARE_FUNC, 1],
    [TEXTURE_COMPARE_MODE, 1],
    [TEXTURE_LOD_BIAS, 1],
    [TEXTURE_MAG_FILTER, 1],
    [TEXTURE_MAX_ANISOTROPY, 1],
    [TEXTURE_MAX_LEVEL, 1],
    [TEXTURE_MAX_LOD, 1],
    [TEXTURE_MIN_FILTER, 1],
    [TEXTURE_MIN_LOD, 1],
    [TEXTURE_SWIZZLE_A, 1],
    [TEXTURE_SWIZZLE_B, 1],
    [TEXTURE_SWIZZLE_G, 1],
    [TEXTURE_SWIZZLE_R, 1],
    [TEXTURE_WRAP_R, 1],
    [TEXTURE_WRAP_S, 1],
    [TEXTURE_WRAP_T, 1],
    [TEXTURE_BORDER_COLOR, 4],
    [TEXTURE_SWIZZLE_RGBA, 4],
]);

const POINT_PARAMETER_VALUES: Map<number, number> = new Map([
    [POINT_FADE_THRESHOLD_SIZE, 1],
    [POINT_SPRITE_COORD_ORIGIN, 1],
]);

const PATCH_PARAMETER_VALUES: Map<number, number> = new Map([
    [PATCH_DEFAULT_INNER_LEVEL, 2],
    [PATCH_DEFAULT_OUTER_LEVEL, 4],
]);

const { isTypedArray } = types;

const COMPRESSED_BLOCK_STORE = [
    UNPACK_COMPRESSED_BLOCK_WIDTH,
    UNPACK_COMPRESSED_BLOCK_HEIGHT,
    UNPACK_COMPRESSED_BLOCK_DEPTH,
    UNPACK_COMPRESSED_BLOCK_SIZE,
];

const PACK_BUFFER: PixelBuffer = {
    target: PIXEL_PACK_BUFFER,
    binding: PIXEL_PACK_BUFFER_BINDING,
    name: "PIXEL_PACK_BUFFER",
    viewRefusal: "Reads into a typed array need no buffer bound to PIXEL_PACK_BUFFER",
    offsetRefusal: "Reads at an offset need a buffer bound to PIXEL_PACK_BUFFER",
};

const UNPACK_BUFFER: PixelBuffer = {
    target: PIXEL_UNPACK_BUFFER,
    binding: PIXEL_UNPACK_BUFFER_BINDING,
    name: "PIXEL_UNPACK_BUFFER",
    viewRefusal: "Uploads from a typed array need no buffer bound to PIXEL_UNPACK_BUFFER",
    offsetRefusal: "Uploads from an offset need a buffer bound to PIXEL_UNPACK_BUFFER",
};

const contextApi = (): ContextApi => {
    const version = versionString();

    if (!version.startsWith("OpenGL ES")) {
        return "gl";
    }

    return /^OpenGL ES 2\./.test(version) ? "gles2" : "gles3";
};

const pixelBytes = (format: number, type: number): number => {
    const packed = PACKED_PIXEL_BYTES.get(type);

    if (packed !== undefined) {
        return packed;
    }

    const components = COMPONENTS.get(format);
    const componentBytes = COMPONENT_BYTES.get(type);

    if (components === undefined || componentBytes === undefined) {
        throw new RangeError(
            `The bindings cannot size pixels of format 0x${format.toString(16)} and type 0x${type.toString(16)}`,
        );
    }

    return components * componentBytes;
};

const imageBytes = (store: PixelStore, groupBytes: number, size: ImageSize): number => {
    const rowPixels = store.rowLength > 0 ? store.rowLength : size.width;
    const rowBytes = Math.ceil((groupBytes * rowPixels) / store.alignment) * store.alignment;
    const imageRows = store.imageHeight > 0 ? store.imageHeight : size.height;
    const sliceBytes = rowBytes * imageRows;
    const skipBytes = store.skipImages * sliceBytes + store.skipRows * rowBytes + store.skipPixels * groupBytes;

    return skipBytes + (size.depth - 1) * sliceBytes + (size.height - 1) * rowBytes + size.width * groupBytes;
};

const isEmpty = ({ width, height, depth }: ImageSize): boolean => width <= 0 || height <= 0 || depth <= 0;

const unpackStore = (api: ContextApi, dimensions: number): PixelStore => {
    const alignment = readInteger(UNPACK_ALIGNMENT);

    if (api === "gles2") {
        return { alignment, rowLength: 0, imageHeight: 0, skipPixels: 0, skipRows: 0, skipImages: 0 };
    }

    return {
        alignment,
        rowLength: readInteger(UNPACK_ROW_LENGTH),
        imageHeight: dimensions === 3 ? readInteger(UNPACK_IMAGE_HEIGHT) : 0,
        skipPixels: readInteger(UNPACK_SKIP_PIXELS),
        skipRows: readInteger(UNPACK_SKIP_ROWS),
        skipImages: dimensions === 3 ? readInteger(UNPACK_SKIP_IMAGES) : 0,
    };
};

const packStore = (api: ContextApi): PixelStore => {
    const alignment = readInteger(PACK_ALIGNMENT);

    if (api === "gles2") {
        return { alignment, rowLength: 0, imageHeight: 0, skipPixels: 0, skipRows: 0, skipImages: 0 };
    }

    return {
        alignment,
        rowLength: readInteger(PACK_ROW_LENGTH),
        imageHeight: 0,
        skipPixels: readInteger(PACK_SKIP_PIXELS),
        skipRows: readInteger(PACK_SKIP_ROWS),
        skipImages: 0,
    };
};

const boundPixelBuffer = (api: ContextApi, buffer: PixelBuffer): number =>
    api === "gles2" ? 0 : readInteger(buffer.binding);

const requireBufferRange = (api: ContextApi, buffer: PixelBuffer, offset: number, bytes: () => number): void => {
    if (!(Number.isSafeInteger(offset) && offset >= 0)) {
        throw new RangeError(`Offsets into ${buffer.name} must be non-negative safe integers`);
    }

    const bound = boundPixelBuffer(api, buffer);

    if (bound === 0) {
        throw new RangeError(buffer.offsetRefusal);
    }

    const size = readSize(buffer.target, bound);
    const end = offset + bytes();

    if (!(size >= end)) {
        throw new RangeError(
            `The buffer bound to ${buffer.name} holds ${String(size)} bytes, but the call accesses ${String(end)}`,
        );
    }
};

const transferBytes = (api: ContextApi, buffer: PixelBuffer, pixels: PixelData, bytes: () => number): number => {
    if (typeof pixels === "number") {
        requireBufferRange(api, buffer, pixels, bytes);

        return 0;
    }

    if (boundPixelBuffer(api, buffer) === 0) {
        return bytes();
    }

    if (pixels !== null) {
        throw new RangeError(buffer.viewRefusal);
    }

    return 0;
};

const ownElements = <E, V extends ArrayLike<E>>(values: readonly E[] | V): readonly E[] | V =>
    isTypedArray(values) && !isSharedView(values) ? values : Array.from<E>(values);

const requireBytes = (name: string, view: ArrayBufferView | number | null, required: number): void => {
    const available = view === null || typeof view === "number" ? 0 : viewMemory(view).byteLength;

    if (!(available >= required)) {
        throw new RangeError(`\`${name}\` holds ${String(available)} bytes, but the call accesses ${String(required)}`);
    }
};

const requireElements = (name: string, values: ArrayLike<unknown>, required: number): void => {
    const available = elementCount(values);

    if (!(available >= required)) {
        throw new RangeError(`\`${name}\` has ${String(available)} elements, but the call reads ${String(required)}`);
    }
};

const requireStringBytes = (name: string, text: string, length: number): void => {
    if (length >= 0 && !(Buffer.byteLength(text) >= length)) {
        throw new RangeError(`\`${name}\` holds fewer than ${String(length)} UTF-8 bytes`);
    }
};

const requireStringLengths = (
    name: string,
    texts: readonly string[],
    lengths: ArrayLike<number> | null,
    count: number,
): void => {
    if (lengths === null) {
        return;
    }

    requireElements(`${name} lengths`, lengths, count);

    for (let index = 0; index < count; index++) {
        requireStringBytes(`${name}[${String(index)}]`, texts[index] ?? "", lengths[index] ?? 0);
    }
};

const unpackedImageBytes = (
    pixels: PixelData,
    dimensions: number,
    format: number,
    type: number,
    size: ImageSize,
): number => {
    const api = contextApi();

    return transferBytes(api, UNPACK_BUFFER, pixels, () =>
        isEmpty(size) ? 0 : imageBytes(unpackStore(api, dimensions), pixelBytes(format, type), size),
    );
};

const packedImageBytes = (pixels: PixelData, format: number, type: number, width: number, height: number): number => {
    const api = contextApi();
    const size = { width, height, depth: 1 };

    return transferBytes(api, PACK_BUFFER, pixels, () =>
        isEmpty(size) ? 0 : imageBytes(packStore(api), pixelBytes(format, type), size),
    );
};

const packedBytes = (data: PixelData, count: number): number =>
    transferBytes(contextApi(), PACK_BUFFER, data, () => count);

const compressedBytes = (data: PixelData, imageSize: number): number => {
    const api = contextApi();

    return transferBytes(api, UNPACK_BUFFER, data, () => {
        if (api === "gl" && COMPRESSED_BLOCK_STORE.some((pname) => readInteger(pname) !== 0)) {
            throw new RangeError(
                "Compressed uploads from client memory or an offset need the UNPACK_COMPRESSED_BLOCK_* state at 0",
            );
        }

        return imageSize;
    });
};

const textureParameterValues = (pname: number): number => TEXTURE_PARAMETER_VALUES.get(pname) ?? 4;
const pointParameterValues = (pname: number): number => POINT_PARAMETER_VALUES.get(pname) ?? 3;
const patchParameterValues = (pname: number): number => PATCH_PARAMETER_VALUES.get(pname) ?? 4;
const clearValueCount = (buffer: number): number => (buffer === DEPTH || buffer === STENCIL ? 1 : 4);

export {
    clearValueCount,
    compressedBytes,
    ownElements,
    packedBytes,
    packedImageBytes,
    patchParameterValues,
    pixelBytes,
    pointParameterValues,
    requireBytes,
    requireElements,
    requireStringBytes,
    requireStringLengths,
    textureParameterValues,
    unpackedImageBytes,
};
export * from "./state.js";
