import { getHandle, initializeWrapper, reportExternalMemory } from "@gtkx/runtime/internal";
import { MemoryFormat, Texture } from "../gdk.js";

const FORMATS_BY_BYTES_PER_PIXEL: [number, MemoryFormat[]][] = [
    [1, [MemoryFormat.G8, MemoryFormat.A8]],
    [1.125, [MemoryFormat.G8_B8_R8_410, MemoryFormat.G8_R8_B8_410]],
    [
        1.5,
        [
            MemoryFormat.G8_B8R8_420,
            MemoryFormat.G8_R8B8_420,
            MemoryFormat.G8_B8_R8_411,
            MemoryFormat.G8_R8_B8_411,
            MemoryFormat.G8_B8_R8_420,
            MemoryFormat.G8_R8_B8_420,
        ],
    ],
    [
        2,
        [
            MemoryFormat.G8A8_PREMULTIPLIED,
            MemoryFormat.G8A8,
            MemoryFormat.G16,
            MemoryFormat.A16,
            MemoryFormat.A16_FLOAT,
            MemoryFormat.G8_B8R8_422,
            MemoryFormat.G8_R8B8_422,
            MemoryFormat.G8_B8_R8_422,
            MemoryFormat.G8_R8_B8_422,
            MemoryFormat.G8B8G8R8_422,
            MemoryFormat.G8R8G8B8_422,
            MemoryFormat.R8G8B8G8_422,
            MemoryFormat.B8G8R8G8_422,
        ],
    ],
    [
        3,
        [
            MemoryFormat.R8G8B8,
            MemoryFormat.B8G8R8,
            MemoryFormat.G8_B8R8_444,
            MemoryFormat.G8_R8B8_444,
            MemoryFormat.G8_B8_R8_444,
            MemoryFormat.G8_R8_B8_444,
            MemoryFormat.G10X6_B10X6R10X6_420,
            MemoryFormat.G12X4_B12X4R12X4_420,
            MemoryFormat.G16_B16R16_420,
            MemoryFormat.X6G10_X6B10_X6R10_420,
            MemoryFormat.X4G12_X4B12_X4R12_420,
            MemoryFormat.G16_B16_R16_420,
        ],
    ],
    [
        4,
        [
            MemoryFormat.B8G8R8A8_PREMULTIPLIED,
            MemoryFormat.A8R8G8B8_PREMULTIPLIED,
            MemoryFormat.R8G8B8A8_PREMULTIPLIED,
            MemoryFormat.A8B8G8R8_PREMULTIPLIED,
            MemoryFormat.B8G8R8A8,
            MemoryFormat.A8R8G8B8,
            MemoryFormat.R8G8B8A8,
            MemoryFormat.A8B8G8R8,
            MemoryFormat.B8G8R8X8,
            MemoryFormat.X8R8G8B8,
            MemoryFormat.R8G8B8X8,
            MemoryFormat.X8B8G8R8,
            MemoryFormat.G16A16_PREMULTIPLIED,
            MemoryFormat.G16A16,
            MemoryFormat.A32_FLOAT,
            MemoryFormat.X6G10_X6B10_X6R10_422,
            MemoryFormat.X4G12_X4B12_X4R12_422,
            MemoryFormat.G16_B16_R16_422,
        ],
    ],
    [
        6,
        [
            MemoryFormat.R16G16B16,
            MemoryFormat.R16G16B16_FLOAT,
            MemoryFormat.X6G10_X6B10_X6R10_444,
            MemoryFormat.X4G12_X4B12_X4R12_444,
            MemoryFormat.G16_B16_R16_444,
        ],
    ],
    [
        8,
        [
            MemoryFormat.R16G16B16A16_PREMULTIPLIED,
            MemoryFormat.R16G16B16A16,
            MemoryFormat.R16G16B16A16_FLOAT_PREMULTIPLIED,
            MemoryFormat.R16G16B16A16_FLOAT,
        ],
    ],
    [12, [MemoryFormat.R32G32B32_FLOAT]],
    [16, [MemoryFormat.R32G32B32A32_FLOAT_PREMULTIPLIED, MemoryFormat.R32G32B32A32_FLOAT]],
];

const BYTES_PER_PIXEL = new Map(
    FORMATS_BY_BYTES_PER_PIXEL.flatMap(([bytes, formats]) => formats.map((format) => [format, bytes] as const)),
);

Object.defineProperty(Texture.prototype, initializeWrapper, {
    value: function (this: Texture): void {
        const bytesPerPixel = BYTES_PER_PIXEL.get(this.getFormat());

        if (bytesPerPixel !== undefined) {
            reportExternalMemory(getHandle(this), Math.ceil(this.getWidth() * this.getHeight() * bytesPerPixel));
        }
    },
});
