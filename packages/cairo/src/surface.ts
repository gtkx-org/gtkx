import {
    alloc,
    type ExternalObject,
    getHandle,
    type Handle,
    opaquePointerT,
    readPointerField,
    registerWrapperClass,
    registerWrapperClassResolver,
    reportExternalMemory,
    resolveFunction,
    setHandle,
    t,
    toClosure,
    wrapHandle,
    type WrapperClassResolver,
    write,
} from "@gtkx/runtime/internal";
import type { DeviceOffset, DeviceScale, FallbackResolution, InkExtents, RectangleData, WriteFunc } from "./types.js";
import { Device } from "./device.js";
import {
    type Content,
    type Format,
    type PdfMetadata,
    type PdfOutlineFlags,
    type PdfVersion,
    type PsLevel,
    Status,
    SurfaceType,
    type SvgUnit,
    type SvgVersion,
} from "./enums.js";
import { FontOptions } from "./font-options.js";
import {
    bindCairo,
    type BoundFunction,
    cairoGType,
    CLOSURE_FULL_T,
    CLOSURE_T,
    DEVICE_T,
    FONT_OPTIONS_T,
    GOBJECT_LIBRARY,
    RECTANGLE_T,
    SURFACE_FULL_T,
    SURFACE_T,
} from "./lib.js";
import { checkSurface, checkUnfinished } from "./status.js";

const SURFACE_TYPE = cairoGType("cairo_gobject_surface_get_type");
const IMAGE_DATA_T = opaquePointerT("CairoImageData");
const LIBC_LIBRARY = "libc.so.6";
const GLIB_LIBRARY = "libglib-2.0.so.0";
const RECTANGLE_SIZE = 32;
const DOUBLE = t.fieldAt(t.float64);
const DEVICE_PAIR_ARGS = [SURFACE_T, t.float64, t.float64];
const DEVICE_PAIR_OUT_ARGS = [SURFACE_T, t.ref(t.float64), t.ref(t.float64)];
const SIMILAR_ARGS = [SURFACE_T, t.int32, t.int32, t.int32];
const cairoSurfaceCreateSimilar = bindCairo("cairo_surface_create_similar", SIMILAR_ARGS, SURFACE_FULL_T);
const cairoSurfaceCreateSimilarImage = bindCairo("cairo_surface_create_similar_image", SIMILAR_ARGS, SURFACE_FULL_T);

const cairoSurfaceCreateForRectangle = bindCairo(
    "cairo_surface_create_for_rectangle",
    [SURFACE_T, t.float64, t.float64, t.float64, t.float64],
    SURFACE_FULL_T,
);

const cairoSurfaceWriteToPng = bindCairo("cairo_surface_write_to_png", [SURFACE_T, t.string("borrowed")], t.int32);

const WRITE_FUNC_T = t.callback(
    [t.buffer, t.sizedArray(t.uint8, 2, "borrowed", { isBytes: true }), t.uint32],
    t.int32,
    { hasUserData: true, userDataIndex: 0, errorReturn: Status.WRITE_ERROR },
);

const cairoSurfaceWriteToPngStream = bindCairo("cairo_surface_write_to_png_stream", [SURFACE_T, WRITE_FUNC_T], t.int32);

const cairoSurfaceSetUserData = bindCairo(
    "cairo_surface_set_user_data",
    [SURFACE_T, t.buffer, CLOSURE_FULL_T, t.buffer],
    t.int32,
);

const WRITE_CLOSURE_KEY = alloc(4);
const CCLOSURE_CALLBACK_OFFSET = 32;
const closureRef = t.bind(GOBJECT_LIBRARY, "g_closure_ref", [CLOSURE_T], CLOSURE_FULL_T);
const closureUnref = resolveFunction(GOBJECT_LIBRARY, "g_closure_unref");
const cairoSurfaceStatus = bindCairo("cairo_surface_status", [SURFACE_T], t.int32);
const cairoSurfaceFinish = bindCairo("cairo_surface_finish", [SURFACE_T], t.void);
const cairoSurfaceFlush = bindCairo("cairo_surface_flush", [SURFACE_T], t.void);
const cairoSurfaceGetDevice = bindCairo("cairo_surface_get_device", [SURFACE_T], DEVICE_T);
const cairoSurfaceGetFontOptions = bindCairo("cairo_surface_get_font_options", [SURFACE_T, FONT_OPTIONS_T], t.void);
const cairoSurfaceGetContent = bindCairo("cairo_surface_get_content", [SURFACE_T], t.int32);
const cairoSurfaceMarkDirty = bindCairo("cairo_surface_mark_dirty", [SURFACE_T], t.void);

const cairoSurfaceMarkDirtyRectangle = bindCairo(
    "cairo_surface_mark_dirty_rectangle",
    [SURFACE_T, t.int32, t.int32, t.int32, t.int32],
    t.void,
);

const cairoSurfaceSetDeviceOffset = bindCairo("cairo_surface_set_device_offset", DEVICE_PAIR_ARGS, t.void);
const cairoSurfaceGetDeviceOffset = bindCairo("cairo_surface_get_device_offset", DEVICE_PAIR_OUT_ARGS, t.void);
const cairoSurfaceGetDeviceScale = bindCairo("cairo_surface_get_device_scale", DEVICE_PAIR_OUT_ARGS, t.void);
const cairoSurfaceSetDeviceScale = bindCairo("cairo_surface_set_device_scale", DEVICE_PAIR_ARGS, t.void);
const cairoSurfaceSetFallbackResolution = bindCairo("cairo_surface_set_fallback_resolution", DEVICE_PAIR_ARGS, t.void);

const cairoSurfaceGetFallbackResolution = bindCairo(
    "cairo_surface_get_fallback_resolution",
    DEVICE_PAIR_OUT_ARGS,
    t.void,
);

const cairoSurfaceGetType = bindCairo("cairo_surface_get_type", [SURFACE_T], t.int32);
const cairoSurfaceGetReferenceCount = bindCairo("cairo_surface_get_reference_count", [SURFACE_T], t.int32);
const cairoSurfaceCopyPage = bindCairo("cairo_surface_copy_page", [SURFACE_T], t.void);
const cairoSurfaceShowPage = bindCairo("cairo_surface_show_page", [SURFACE_T], t.void);
const cairoSurfaceHasShowTextGlyphs = bindCairo("cairo_surface_has_show_text_glyphs", [SURFACE_T], t.boolean);

const cairoSurfaceSupportsMimeType = bindCairo(
    "cairo_surface_supports_mime_type",
    [SURFACE_T, t.string("borrowed")],
    t.boolean,
);

const cairoSurfaceSetMimeData = bindCairo(
    "cairo_surface_set_mime_data",
    [SURFACE_T, t.string("borrowed"), t.buffer, t.uint64, t.buffer, t.buffer],
    t.int32,
);

const memdup = t.bind(GLIB_LIBRARY, "g_memdup2", [t.buffer, t.uint64], t.buffer);
const free = resolveFunction(GLIB_LIBRARY, "g_free");

const cairoImageSurfaceCreate = bindCairo("cairo_image_surface_create", [t.int32, t.int32, t.int32], SURFACE_FULL_T);

const cairoImageSurfaceCreateFromPng = bindCairo(
    "cairo_image_surface_create_from_png",
    [t.string("borrowed")],
    SURFACE_FULL_T,
);

const cairoImageSurfaceGetData = bindCairo("cairo_image_surface_get_data", [SURFACE_T], IMAGE_DATA_T);
const cairoImageSurfaceGetWidth = bindCairo("cairo_image_surface_get_width", [SURFACE_T], t.int32);
const cairoImageSurfaceGetHeight = bindCairo("cairo_image_surface_get_height", [SURFACE_T], t.int32);
const cairoImageSurfaceGetFormat = bindCairo("cairo_image_surface_get_format", [SURFACE_T], t.int32);
const cairoImageSurfaceGetStride = bindCairo("cairo_image_surface_get_stride", [SURFACE_T], t.int32);
const cairoRecordingSurfaceCreate = bindCairo("cairo_recording_surface_create", [t.int32, RECTANGLE_T], SURFACE_FULL_T);

const cairoRecordingSurfaceInkExtents = bindCairo(
    "cairo_recording_surface_ink_extents",
    [SURFACE_T, t.ref(t.float64), t.ref(t.float64), t.ref(t.float64), t.ref(t.float64)],
    t.void,
);

const cairoRecordingSurfaceGetExtents = bindCairo(
    "cairo_recording_surface_get_extents",
    [SURFACE_T, RECTANGLE_T],
    t.boolean,
);

const FILE_ARGS = [t.string("borrowed"), t.float64, t.float64];
const STREAM_ARGS = [t.buffer, t.buffer, t.float64, t.float64];
const ENUM_ARGS = [SURFACE_T, t.int32];
const TEXT_ARGS = [SURFACE_T, t.string("borrowed")];
const ENUM_LIST_OUT_ARGS = [t.ref(t.sizedArray(t.int32, 1, "borrowed")), t.ref(t.int32)];
const cairoPdfSurfaceCreate = bindCairo("cairo_pdf_surface_create", FILE_ARGS, SURFACE_FULL_T);

const cairoPdfSurfaceCreateForStream = bindCairo("cairo_pdf_surface_create_for_stream", STREAM_ARGS, SURFACE_FULL_T);

const cairoPdfGetVersions = bindCairo("cairo_pdf_get_versions", ENUM_LIST_OUT_ARGS, t.void);
const cairoPdfVersionToString = bindCairo("cairo_pdf_version_to_string", [t.int32], t.string("borrowed"));
const cairoPdfSurfaceRestrictToVersion = bindCairo("cairo_pdf_surface_restrict_to_version", ENUM_ARGS, t.void);
const cairoPdfSurfaceSetSize = bindCairo("cairo_pdf_surface_set_size", DEVICE_PAIR_ARGS, t.void);
const cairoPdfSurfaceSetPageLabel = bindCairo("cairo_pdf_surface_set_page_label", TEXT_ARGS, t.void);

const cairoPdfSurfaceSetThumbnailSize = bindCairo(
    "cairo_pdf_surface_set_thumbnail_size",
    [SURFACE_T, t.int32, t.int32],
    t.void,
);

const cairoPdfSurfaceAddOutline = bindCairo(
    "cairo_pdf_surface_add_outline",
    [SURFACE_T, t.int32, t.string("borrowed"), t.string("borrowed"), t.int32],
    t.int32,
);

const cairoPdfSurfaceSetMetadata = bindCairo(
    "cairo_pdf_surface_set_metadata",
    [SURFACE_T, t.int32, t.string("borrowed")],
    t.void,
);

const cairoPdfSurfaceSetCustomMetadata = bindCairo(
    "cairo_pdf_surface_set_custom_metadata",
    [SURFACE_T, t.string("borrowed"), t.string("borrowed")],
    t.void,
);

const cairoPsSurfaceCreate = bindCairo("cairo_ps_surface_create", FILE_ARGS, SURFACE_FULL_T);

const cairoPsSurfaceCreateForStream = bindCairo("cairo_ps_surface_create_for_stream", STREAM_ARGS, SURFACE_FULL_T);

const cairoPsGetLevels = bindCairo("cairo_ps_get_levels", ENUM_LIST_OUT_ARGS, t.void);
const cairoPsLevelToString = bindCairo("cairo_ps_level_to_string", [t.int32], t.string("borrowed"));
const cairoPsSurfaceRestrictToLevel = bindCairo("cairo_ps_surface_restrict_to_level", ENUM_ARGS, t.void);
const cairoPsSurfaceSetEps = bindCairo("cairo_ps_surface_set_eps", [SURFACE_T, t.boolean], t.void);
const cairoPsSurfaceGetEps = bindCairo("cairo_ps_surface_get_eps", [SURFACE_T], t.boolean);
const cairoPsSurfaceSetSize = bindCairo("cairo_ps_surface_set_size", DEVICE_PAIR_ARGS, t.void);
const cairoPsSurfaceDscComment = bindCairo("cairo_ps_surface_dsc_comment", TEXT_ARGS, t.void);
const cairoPsSurfaceDscBeginSetup = bindCairo("cairo_ps_surface_dsc_begin_setup", [SURFACE_T], t.void);
const cairoPsSurfaceDscBeginPageSetup = bindCairo("cairo_ps_surface_dsc_begin_page_setup", [SURFACE_T], t.void);
const cairoSvgSurfaceCreate = bindCairo("cairo_svg_surface_create", FILE_ARGS, SURFACE_FULL_T);

const cairoSvgSurfaceCreateForStream = bindCairo("cairo_svg_surface_create_for_stream", STREAM_ARGS, SURFACE_FULL_T);

const cairoSvgGetVersions = bindCairo("cairo_svg_get_versions", ENUM_LIST_OUT_ARGS, t.void);
const cairoSvgVersionToString = bindCairo("cairo_svg_version_to_string", [t.int32], t.string("borrowed"));
const cairoSvgSurfaceRestrictToVersion = bindCairo("cairo_svg_surface_restrict_to_version", ENUM_ARGS, t.void);
const cairoSvgSurfaceSetDocumentUnit = bindCairo("cairo_svg_surface_set_document_unit", ENUM_ARGS, t.void);
const cairoSvgSurfaceGetDocumentUnit = bindCairo("cairo_svg_surface_get_document_unit", [SURFACE_T], t.int32);

const wrapSurface = (handle: unknown): Surface => wrapHandle(handle as ExternalObject<Handle>, Surface);

const ownSurface = (handle: ExternalObject<Handle>): ExternalObject<Handle> => {
    const surface = checkSurface(handle);

    if (cairoSurfaceGetType(surface) === SurfaceType.IMAGE) {
        const bytes = (cairoImageSurfaceGetStride(surface) as number) * (cairoImageSurfaceGetHeight(surface) as number);
        reportExternalMemory(surface, bytes);
    }

    return surface;
};

const toStatusWriter =
    (write: WriteFunc) =>
    (data: Uint8Array<ArrayBuffer>): Status => {
        write(data);

        return Status.SUCCESS;
    };

const createForStream = (
    create: BoundFunction,
    write: WriteFunc,
    widthInPoints: number,
    heightInPoints: number,
): ExternalObject<Handle> => {
    const closure = closureRef(toClosure(toStatusWriter(write), WRITE_FUNC_T)) as ExternalObject<Handle>;
    const writeFunction = readPointerField(closure, t.buffer, CCLOSURE_CALLBACK_OFFSET);
    const surface = checkSurface(create(writeFunction, null, widthInPoints, heightInPoints) as ExternalObject<Handle>);
    cairoSurfaceSetUserData(surface, WRITE_CLOSURE_KEY, closure, closureUnref);

    return surface;
};

const readPair = <T>(boundFn: BoundFunction, self: object, build: (first: number, second: number) => T): T => {
    const first = { value: 0 };
    const second = { value: 0 };
    boundFn(getHandle(self), first, second);

    return build(first.value, second.value);
};

const allocRectangle = (rect: RectangleData): ExternalObject<Handle> => {
    const buffer = alloc(RECTANGLE_SIZE);
    write(buffer, t.float64, 0, rect.x);
    write(buffer, t.float64, 8, rect.y);
    write(buffer, t.float64, 16, rect.width);
    write(buffer, t.float64, 24, rect.height);

    return buffer;
};

const readRectangle = (buffer: ExternalObject<Handle>): RectangleData => ({
    x: DOUBLE.read(buffer, 0) as number,
    y: DOUBLE.read(buffer, 8) as number,
    width: DOUBLE.read(buffer, 16) as number,
    height: DOUBLE.read(buffer, 24) as number,
});

const createRecordingSurface = (content: Content, extents?: RectangleData): ExternalObject<Handle> => {
    const rectangle = extents === undefined ? null : allocRectangle(extents);

    return cairoRecordingSurfaceCreate(content, rectangle) as ExternalObject<Handle>;
};

const readEnumList = (boundFn: BoundFunction): unknown => {
    const values = { value: null };
    boundFn(values, { value: 0 });

    return values.value;
};

const surfaceClassFor: WrapperClassResolver = (handle) => {
    switch (cairoSurfaceGetType(handle) as SurfaceType) {
        case SurfaceType.IMAGE: {
            return ImageSurface;
        }
        case SurfaceType.RECORDING: {
            return RecordingSurface;
        }
        case SurfaceType.PDF: {
            return PdfSurface;
        }
        case SurfaceType.PS: {
            return PsSurface;
        }
        case SurfaceType.SVG: {
            return SvgSurface;
        }
        default: {
            return Surface;
        }
    }
};

/**
 * A cairo surface (`cairo_surface_t`): the target a context draws onto. Surfaces come from the `create*`
 * statics, from the constructors of the subclasses, or from GTK, and wrap as the concrete class their backend
 * reports (`instanceof ImageSurface` for an image surface, `instanceof PdfSurface` for a PDF surface).
 */
abstract class Surface {
    static {
        registerWrapperClass(this, SURFACE_TYPE);
        registerWrapperClassResolver(this, surfaceClassFor);
    }

    /** Creates a surface of the given `content` and size as compatible as possible with `other`. */
    static createSimilar(other: Surface, content: Content, width: number, height: number): Surface {
        const handle = cairoSurfaceCreateSimilar(getHandle(other), content, width, height) as ExternalObject<Handle>;

        return wrapSurface(ownSurface(handle));
    }

    /** Creates an image surface of the given `format` and size as compatible as possible with `other`. */
    static createSimilarImage(other: Surface, format: Format, width: number, height: number): ImageSurface {
        const handle = cairoSurfaceCreateSimilarImage(
            getHandle(other),
            format,
            width,
            height,
        ) as ExternalObject<Handle>;

        return wrapHandle(ownSurface(handle), ImageSurface);
    }

    /** Creates a surface that draws onto the given rectangle of `target`. */
    static createForRectangle(target: Surface, x: number, y: number, width: number, height: number): Surface {
        const handle = cairoSurfaceCreateForRectangle(getHandle(target), x, y, width, height) as ExternalObject<Handle>;

        return wrapSurface(checkSurface(handle));
    }

    /** GType of `CairoSurface`, the boxed type this class is registered under. */
    declare __type__: bigint;

    /** Writes the surface to a PNG file at `filename` and returns the resulting status. */
    writeToPng(filename: string): Status {
        return cairoSurfaceWriteToPng(getHandle(this), filename) as Status;
    }

    /** Writes the surface as a PNG through `write` and returns the resulting status. */
    writeToPngStream(write: WriteFunc): Status {
        return cairoSurfaceWriteToPngStream(getHandle(this), toStatusWriter(write)) as Status;
    }

    /** Returns the error status of the surface, `Status.SUCCESS` when it is usable. */
    status(): Status {
        return cairoSurfaceStatus(getHandle(this)) as Status;
    }

    /**
     * Finishes the surface and drops its backend resources; further drawing reports an error. A PDF, PostScript
     * or SVG surface writes the rest of its file or stream now, and a stream's write function is released.
     *
     * @throws {Error} When the surface is in an error state afterwards, such as when its file could not be written.
     */
    finish(): void {
        const handle = getHandle(this);

        try {
            cairoSurfaceFinish(handle);
        } finally {
            cairoSurfaceSetUserData(handle, WRITE_CLOSURE_KEY, null, null);
        }

        checkSurface(handle);
    }

    /**
     * Performs any pending drawing so the backend storage is up to date, and removes the data `setMimeData()`
     * attached.
     */
    flush(): void {
        cairoSurfaceFlush(getHandle(this));
    }

    /** Returns the managed device behind the surface, or null when it has none. */
    getDevice(): Device | null {
        const handle = cairoSurfaceGetDevice(getHandle(this)) as ExternalObject<Handle> | null;

        return handle === null ? null : wrapHandle(handle, Device);
    }

    /** Returns the font options the surface's backend prefers for rendering text. */
    getFontOptions(): FontOptions {
        const options = FontOptions.create();
        cairoSurfaceGetFontOptions(getHandle(this), getHandle(options));

        return options;
    }

    /** Returns whether the surface holds color, alpha or both. */
    getContent(): Content {
        return cairoSurfaceGetContent(getHandle(this)) as Content;
    }

    /** Flushes the surface, then tells cairo that its storage was modified outside of cairo. */
    markDirty(): void {
        const handle = getHandle(this);
        cairoSurfaceFlush(handle);
        cairoSurfaceMarkDirty(handle);
    }

    /** Flushes the surface, then tells cairo that the given rectangle of its storage was modified outside of cairo. */
    markDirtyRectangle(x: number, y: number, width: number, height: number): void {
        const handle = getHandle(this);
        cairoSurfaceFlush(handle);
        cairoSurfaceMarkDirtyRectangle(handle, x, y, width, height);
    }

    /** Sets the offset added to device coordinates when drawing onto the surface. */
    setDeviceOffset(xOffset: number, yOffset: number): void {
        cairoSurfaceSetDeviceOffset(getHandle(this), xOffset, yOffset);
    }

    /** Returns the offset added to device coordinates when drawing onto the surface. */
    getDeviceOffset(): DeviceOffset {
        return readPair(cairoSurfaceGetDeviceOffset, this, (xOffset, yOffset) => ({ xOffset, yOffset }));
    }

    /** Returns the scale applied between user and device units. */
    getDeviceScale(): DeviceScale {
        return readPair(cairoSurfaceGetDeviceScale, this, (xScale, yScale) => ({ xScale, yScale }));
    }

    /** Sets the scale applied between user and device units. */
    setDeviceScale(xScale: number, yScale: number): void {
        cairoSurfaceSetDeviceScale(getHandle(this), xScale, yScale);
    }

    /** Sets the resolution used when vector content has to be rasterized. */
    setFallbackResolution(xPixelsPerInch: number, yPixelsPerInch: number): void {
        cairoSurfaceSetFallbackResolution(getHandle(this), xPixelsPerInch, yPixelsPerInch);
    }

    /** Returns the resolution used when vector content has to be rasterized. */
    getFallbackResolution(): FallbackResolution {
        return readPair(cairoSurfaceGetFallbackResolution, this, (xPixelsPerInch, yPixelsPerInch) => ({
            xPixelsPerInch,
            yPixelsPerInch,
        }));
    }

    /** Returns the backend type of the surface. */
    getType(): SurfaceType {
        return cairoSurfaceGetType(getHandle(this)) as SurfaceType;
    }

    /** Returns the reference count of the surface. */
    getReferenceCount(): number {
        return cairoSurfaceGetReferenceCount(getHandle(this)) as number;
    }

    /** Emits the current page and keeps its content for the next one, on paged backends. */
    copyPage(): void {
        cairoSurfaceCopyPage(getHandle(this));
    }

    /** Emits the current page and starts a blank one, on paged backends. */
    showPage(): void {
        cairoSurfaceShowPage(getHandle(this));
    }

    /** Returns whether the surface supports `Context.showTextGlyphs` natively. */
    hasShowTextGlyphs(): boolean {
        return cairoSurfaceHasShowTextGlyphs(getHandle(this)) as boolean;
    }

    /** Returns whether the surface can embed data of the given MIME type, which a source gets from `setMimeData()`. */
    supportsMimeType(mimeType: string): boolean {
        return cairoSurfaceSupportsMimeType(getHandle(this), mimeType) as boolean;
    }

    /**
     * Attaches a copy of `data`, the picture this surface shows encoded as `mimeType`, such as the bytes of the JPEG
     * file its pixels come from. A surface that supports the type and is painted with this one as its source, such
     * as a `PdfSurface`, then embeds `data` as it is instead of the pixels. Changing this surface, by drawing on it
     * or with `ImageSurface.setData`, removes the data.
     *
     * @throws {Error} When the surface is finished or in an error state.
     * @example
     * ```ts
     * const texture = Gdk.Texture.newFromFilename("photo.jpg");
     * const [pixels] = new Gdk.TextureDownloader(texture).downloadBytes();
     * const photo = new ImageSurface(Format.ARGB32, texture.getWidth(), texture.getHeight());
     * photo.setData(pixels.getData() ?? new Uint8Array());
     * photo.setMimeData("image/jpeg", readFileSync("photo.jpg"));
     *
     * const pdf = new PdfSurface("photo.pdf", photo.getWidth(), photo.getHeight());
     * using cr = Context.create(pdf);
     * cr.setSourceSurface(photo, 0, 0);
     * cr.paint();
     * pdf.finish();
     * ```
     */
    setMimeData(mimeType: string, data: Uint8Array): void {
        const handle = getHandle(this);
        checkUnfinished(handle);
        const copy = memdup(data, data.byteLength);
        cairoSurfaceSetMimeData(handle, mimeType, copy, data.byteLength, free, copy);
    }
}

/** A surface backed by an in-memory pixel buffer, the usual target for offscreen drawing. */
class ImageSurface extends Surface {
    /** Creates an image surface of the given pixel `format` and size, the same as `new ImageSurface(...)`. */
    static create(format: Format, width: number, height: number): ImageSurface {
        return wrapHandle(ownSurface(cairoImageSurfaceCreate(format, width, height) as ExternalObject<Handle>), this);
    }

    /** Loads a PNG file into a new image surface; throws when the file is missing or invalid. */
    static createFromPng(filename: string): ImageSurface {
        return wrapHandle(ownSurface(cairoImageSurfaceCreateFromPng(filename) as ExternalObject<Handle>), this);
    }

    /** Creates an image surface of the given pixel `format` and size. */
    constructor(format: Format, width: number, height: number) {
        super();
        setHandle(this, ownSurface(cairoImageSurfaceCreate(format, width, height) as ExternalObject<Handle>));
    }

    /** Returns the width of the surface in pixels. */
    getWidth(): number {
        return cairoImageSurfaceGetWidth(getHandle(this)) as number;
    }

    /** Returns the height of the surface in pixels. */
    getHeight(): number {
        return cairoImageSurfaceGetHeight(getHandle(this)) as number;
    }

    /** Returns the pixel format of the surface. */
    getFormat(): Format {
        return cairoImageSurfaceGetFormat(getHandle(this)) as Format;
    }

    /** Returns the number of bytes between the starts of consecutive rows. */
    getStride(): number {
        return cairoImageSurfaceGetStride(getHandle(this)) as number;
    }

    /**
     * Returns a copy of the pixel data, `getStride() * getHeight()` bytes in the surface's format.
     *
     * @throws {Error} When the surface is finished or in an error state.
     */
    getData(): Uint8Array<ArrayBuffer> {
        const handle = getHandle(this);
        checkUnfinished(handle);
        cairoSurfaceFlush(handle);
        const totalBytes =
            (cairoImageSurfaceGetStride(handle) as number) * (cairoImageSurfaceGetHeight(handle) as number);

        if (totalBytes === 0) {
            return new Uint8Array(0);
        }

        const getImageData = bindCairo(
            "cairo_image_surface_get_data",
            [SURFACE_T],
            t.fixedArray(t.uint8, totalBytes, "borrowed", { isBytes: true }),
        );

        return getImageData(handle) as Uint8Array<ArrayBuffer>;
    }

    /**
     * Copies `data` into the pixels of the surface and tells cairo they changed, the counterpart of `getData()`.
     * `data` must hold `getStride() * getHeight()` bytes laid out as `getData()` returns them: rows `getStride()`
     * bytes apart, padding included, and each pixel in the surface's format, such as a native-endian 32-bit word
     * with premultiplied alpha for `Format.ARGB32`. Recordings and pages that already used the surface as a
     * source keep its previous pixels.
     *
     * @throws {Error} When `data` holds a different number of bytes, or the surface is finished or in an error state.
     */
    setData(data: Uint8Array): void {
        const handle = getHandle(this);
        checkUnfinished(handle);
        cairoSurfaceFlush(handle);
        const totalBytes =
            (cairoImageSurfaceGetStride(handle) as number) * (cairoImageSurfaceGetHeight(handle) as number);

        const copyPixels = t.bind(
            LIBC_LIBRARY,
            "memcpy",
            [IMAGE_DATA_T, t.fixedArray(t.uint8, totalBytes, "borrowed", { isBytes: true }), t.uint64],
            t.void,
        );

        copyPixels(cairoImageSurfaceGetData(handle), data, totalBytes);
        cairoSurfaceMarkDirty(handle);
    }
}

/** A surface that records the drawing operations applied to it, for replaying them onto other surfaces. */
class RecordingSurface extends Surface {
    /** Creates a recording surface, the same as `new RecordingSurface(...)`. */
    static create(content: Content, extents?: RectangleData): RecordingSurface {
        return new RecordingSurface(content, extents);
    }

    /** Creates a recording surface of the given `content`, bounded to `extents` or unbounded when omitted. */
    constructor(content: Content, extents?: RectangleData) {
        super();
        setHandle(this, checkSurface(createRecordingSurface(content, extents)));
    }

    /** Returns the area that has been drawn on so far. */
    inkExtents(): InkExtents {
        const x0 = { value: 0 };
        const y0 = { value: 0 };
        const width = { value: 0 };
        const height = { value: 0 };
        cairoRecordingSurfaceInkExtents(getHandle(this), x0, y0, width, height);

        return { x0: x0.value, y0: y0.value, width: width.value, height: height.value };
    }

    /** Returns the extents the surface was created with, or null for an unbounded surface. */
    getExtents(): RectangleData | null {
        const buffer = alloc(RECTANGLE_SIZE);
        const isBounded = cairoRecordingSurfaceGetExtents(getHandle(this), buffer) as boolean;

        return isBounded ? readRectangle(buffer) : null;
    }
}

/** The `parentId` that makes an entry passed to `PdfSurface.addOutline` a top-level entry. */
const PDF_OUTLINE_ROOT = 0;

/**
 * A surface that writes the pages drawn on it to a PDF file. Draw a page through a context, call `showPage()` to
 * start the next one, and call `finish()` to complete the file.
 */
class PdfSurface extends Surface {
    /** Creates a PDF surface, the same as `new PdfSurface(...)`. */
    static create(filename: string, widthInPoints: number, heightInPoints: number): PdfSurface {
        return new PdfSurface(filename, widthInPoints, heightInPoints);
    }

    /**
     * Creates a PDF surface that passes its output to `write` instead of a file, with pages of the given size in
     * points (1/72 inch). `finish()` passes the last bytes.
     */
    static createForStream(write: WriteFunc, widthInPoints: number, heightInPoints: number): PdfSurface {
        return wrapHandle(createForStream(cairoPdfSurfaceCreateForStream, write, widthInPoints, heightInPoints), this);
    }

    /** Returns the PDF versions that `restrictToVersion` accepts. */
    static getVersions(): PdfVersion[] {
        return readEnumList(cairoPdfGetVersions) as PdfVersion[];
    }

    /** Returns the name of a PDF version, such as `"PDF 1.4"`. */
    static versionToString(version: PdfVersion): string {
        return cairoPdfVersionToString(version) as string;
    }

    /**
     * Creates a PDF surface writing to `filename`, with pages of the given size in points (1/72 inch).
     *
     * @throws {Error} When the file cannot be opened for writing.
     */
    constructor(filename: string, widthInPoints: number, heightInPoints: number) {
        super();
        const handle = cairoPdfSurfaceCreate(filename, widthInPoints, heightInPoints) as ExternalObject<Handle>;
        setHandle(this, checkSurface(handle));
    }

    /** Restricts the file to the given PDF version. Call it before drawing the first page. */
    restrictToVersion(version: PdfVersion): void {
        cairoPdfSurfaceRestrictToVersion(getHandle(this), version);
    }

    /** Changes the size of the current page and the pages after it, in points. Call it before drawing on the page. */
    setSize(widthInPoints: number, heightInPoints: number): void {
        cairoPdfSurfaceSetSize(getHandle(this), widthInPoints, heightInPoints);
    }

    /**
     * Adds an entry to the document's outline, the bookmarks a viewer lists, and returns the entry's id.
     * `parentId` is `PDF_OUTLINE_ROOT` or the id of another entry, and `linkAttributes` gives the target as the
     * attributes of a `Link` tag do, such as `"page=2"` or `"dest='summary'"`.
     */
    addOutline(parentId: number, text: string, linkAttributes: string, flags: PdfOutlineFlags): number {
        return cairoPdfSurfaceAddOutline(getHandle(this), parentId, text, linkAttributes, flags) as number;
    }

    /** Sets an entry of the document's metadata. */
    setMetadata(metadata: PdfMetadata, value: string): void {
        cairoPdfSurfaceSetMetadata(getHandle(this), metadata, value);
    }

    /** Sets a metadata entry under a name of your own, other than the names `PdfMetadata` and PDF reserve. */
    setCustomMetadata(name: string, value: string): void {
        cairoPdfSurfaceSetCustomMetadata(getHandle(this), name, value);
    }

    /** Sets the label a viewer shows for the current page in place of its number. */
    setPageLabel(label: string): void {
        cairoPdfSurfaceSetPageLabel(getHandle(this), label);
    }

    /** Embeds thumbnails of the given size for the current page and the pages after it; a size of 0 embeds none. */
    setThumbnailSize(width: number, height: number): void {
        cairoPdfSurfaceSetThumbnailSize(getHandle(this), width, height);
    }
}

/**
 * A surface that writes the pages drawn on it to a PostScript file, or to an Encapsulated PostScript file after
 * `setEps(true)`. Call `showPage()` to start the next page and `finish()` to complete the file.
 */
class PsSurface extends Surface {
    /** Creates a PostScript surface, the same as `new PsSurface(...)`. */
    static create(filename: string, widthInPoints: number, heightInPoints: number): PsSurface {
        return new PsSurface(filename, widthInPoints, heightInPoints);
    }

    /**
     * Creates a PostScript surface that passes its output to `write` instead of a file, with pages of the given size in
     * points (1/72 inch). `finish()` passes the last bytes.
     */
    static createForStream(write: WriteFunc, widthInPoints: number, heightInPoints: number): PsSurface {
        return wrapHandle(createForStream(cairoPsSurfaceCreateForStream, write, widthInPoints, heightInPoints), this);
    }

    /** Returns the PostScript language levels that `restrictToLevel` accepts. */
    static getLevels(): PsLevel[] {
        return readEnumList(cairoPsGetLevels) as PsLevel[];
    }

    /** Returns the name of a PostScript language level, such as `"PS Level 2"`. */
    static levelToString(level: PsLevel): string {
        return cairoPsLevelToString(level) as string;
    }

    /**
     * Creates a PostScript surface writing to `filename`, with pages of the given size in points (1/72 inch).
     *
     * @throws {Error} When the file cannot be opened for writing.
     */
    constructor(filename: string, widthInPoints: number, heightInPoints: number) {
        super();
        const handle = cairoPsSurfaceCreate(filename, widthInPoints, heightInPoints) as ExternalObject<Handle>;
        setHandle(this, checkSurface(handle));
    }

    /** Restricts the file to the given PostScript language level. Call it before drawing the first page. */
    restrictToLevel(level: PsLevel): void {
        cairoPsSurfaceRestrictToLevel(getHandle(this), level);
    }

    /**
     * Sets whether the file is Encapsulated PostScript, a single page for embedding in other documents. Call it
     * before drawing the first page.
     */
    setEps(eps: boolean): void {
        cairoPsSurfaceSetEps(getHandle(this), eps);
    }

    /** Returns whether the file is Encapsulated PostScript. */
    getEps(): boolean {
        return cairoPsSurfaceGetEps(getHandle(this)) as boolean;
    }

    /** Changes the size of the current page and the pages after it, in points. Call it before drawing on the page. */
    setSize(widthInPoints: number, heightInPoints: number): void {
        cairoPsSurfaceSetSize(getHandle(this), widthInPoints, heightInPoints);
    }

    /**
     * Writes a Document Structuring Conventions comment, such as `"%%Title: Report"`, into the file's header,
     * into its setup section after `dscBeginSetup()`, or into the current page's setup after
     * `dscBeginPageSetup()`. The comment must start with `%` and hold at most 255 characters.
     */
    dscComment(comment: string): void {
        cairoPsSurfaceDscComment(getHandle(this), comment);
    }

    /** Sends the `dscComment()` calls that follow to the setup section. Call it before drawing the first page. */
    dscBeginSetup(): void {
        cairoPsSurfaceDscBeginSetup(getHandle(this));
    }

    /** Sends the `dscComment()` calls that follow to the current page's setup. Call it before drawing on the page. */
    dscBeginPageSetup(): void {
        cairoPsSurfaceDscBeginPageSetup(getHandle(this));
    }
}

/** A surface that writes what is drawn on it to an SVG file. Call `finish()` to complete the file. */
class SvgSurface extends Surface {
    /** Creates an SVG surface, the same as `new SvgSurface(...)`. */
    static create(filename: string, widthInPoints: number, heightInPoints: number): SvgSurface {
        return new SvgSurface(filename, widthInPoints, heightInPoints);
    }

    /**
     * Creates an SVG surface that passes its output to `write` instead of a file, with a document of the given size in
     * points (1/72 inch). `finish()` passes the last bytes.
     *
     * @example
     * ```ts
     * const svgBytes = (draw: (cr: Context) => void): Uint8Array => {
     *     const chunks: Uint8Array[] = [];
     *     const surface = SvgSurface.createForStream((chunk) => chunks.push(chunk), 200, 100);
     *     using cr = Context.create(surface);
     *     draw(cr);
     *     surface.finish();
     *     return Buffer.concat(chunks);
     * };
     * ```
     */
    static createForStream(write: WriteFunc, widthInPoints: number, heightInPoints: number): SvgSurface {
        return wrapHandle(createForStream(cairoSvgSurfaceCreateForStream, write, widthInPoints, heightInPoints), this);
    }

    /** Returns the SVG versions that `restrictToVersion` accepts. */
    static getVersions(): SvgVersion[] {
        return readEnumList(cairoSvgGetVersions) as SvgVersion[];
    }

    /** Returns the name of an SVG version, such as `"SVG 1.1"`. */
    static versionToString(version: SvgVersion): string {
        return cairoSvgVersionToString(version) as string;
    }

    /**
     * Creates an SVG surface writing to `filename`, with a document of the given size in points (1/72 inch).
     *
     * @throws {Error} When the file cannot be opened for writing.
     */
    constructor(filename: string, widthInPoints: number, heightInPoints: number) {
        super();
        const handle = cairoSvgSurfaceCreate(filename, widthInPoints, heightInPoints) as ExternalObject<Handle>;
        setHandle(this, checkSurface(handle));
    }

    /** Restricts the file to the given SVG version. Call it before drawing. */
    restrictToVersion(version: SvgVersion): void {
        cairoSvgSurfaceRestrictToVersion(getHandle(this), version);
    }

    /**
     * Sets the unit the document's width and height are written in; their numbers stay the size the surface was
     * created with. Call it before drawing.
     */
    setDocumentUnit(unit: SvgUnit): void {
        cairoSvgSurfaceSetDocumentUnit(getHandle(this), unit);
    }

    /** Returns the unit the document's width and height are written in. */
    getDocumentUnit(): SvgUnit {
        return cairoSvgSurfaceGetDocumentUnit(getHandle(this)) as SvgUnit;
    }
}

export { ImageSurface, PDF_OUTLINE_ROOT, PdfSurface, PsSurface, RecordingSurface, Surface, SvgSurface };
