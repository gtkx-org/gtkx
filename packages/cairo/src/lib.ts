import { alloc, type ExternalObject, type Handle, resolveType, t } from "@gtkx/runtime/internal";

type Descriptor = Parameters<typeof t.bind>[3];
type BoundFunction = ReturnType<typeof t.bind>;
type BoxedDescriptor = ReturnType<typeof t.boxed>;

const CAIRO_LIBRARY = "libcairo.so.2";
const CAIRO_GOBJECT_LIBRARY = "libcairo-gobject.so.2";
const GOBJECT_LIBRARY = "libgobject-2.0.so.0";

const CONTEXT_T: BoxedDescriptor = t.boxed("CairoContext", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_GOBJECT_LIBRARY,
    getTypeFnName: "cairo_gobject_context_get_type",
});

const CONTEXT_FULL_T: BoxedDescriptor = { ...CONTEXT_T, ownership: "full" };

const SURFACE_T: BoxedDescriptor = t.boxed("CairoSurface", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_GOBJECT_LIBRARY,
    getTypeFnName: "cairo_gobject_surface_get_type",
});

const SURFACE_FULL_T: BoxedDescriptor = { ...SURFACE_T, ownership: "full" };

const DEVICE_T: BoxedDescriptor = t.boxed("CairoDevice", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_GOBJECT_LIBRARY,
    getTypeFnName: "cairo_gobject_device_get_type",
});

const PATTERN_T: BoxedDescriptor = t.boxed("CairoPattern", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_GOBJECT_LIBRARY,
    getTypeFnName: "cairo_gobject_pattern_get_type",
});

const PATTERN_FULL_T: BoxedDescriptor = { ...PATTERN_T, ownership: "full" };

const REGION_T: BoxedDescriptor = t.boxed("CairoRegion", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_GOBJECT_LIBRARY,
    getTypeFnName: "cairo_gobject_region_get_type",
});

const REGION_FULL_T: BoxedDescriptor = { ...REGION_T, ownership: "full" };

const FONT_OPTIONS_T: BoxedDescriptor = t.boxed("CairoFontOptions", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_GOBJECT_LIBRARY,
    getTypeFnName: "cairo_gobject_font_options_get_type",
});

const FONT_OPTIONS_FULL_T: BoxedDescriptor = { ...FONT_OPTIONS_T, ownership: "full" };

const FONT_FACE_T: BoxedDescriptor = t.boxed("CairoFontFace", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_GOBJECT_LIBRARY,
    getTypeFnName: "cairo_gobject_font_face_get_type",
});

const FONT_FACE_FULL_T: BoxedDescriptor = { ...FONT_FACE_T, ownership: "full" };

const SCALED_FONT_T: BoxedDescriptor = t.boxed("CairoScaledFont", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_GOBJECT_LIBRARY,
    getTypeFnName: "cairo_gobject_scaled_font_get_type",
});

const SCALED_FONT_FULL_T: BoxedDescriptor = { ...SCALED_FONT_T, ownership: "full" };

const MATRIX_T: BoxedDescriptor = t.boxed("cairo_matrix_t", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
    size: 48,
});

const RECTANGLE_T: BoxedDescriptor = t.boxed("cairo_rectangle_t", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
    size: 32,
});

const RECTANGLE_INT_T: BoxedDescriptor = t.boxed("cairo_rectangle_int_t", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
    size: 16,
});

const RECTANGLE_INT_ARRAY_T: BoxedDescriptor = t.boxed("cairo_rectangle_int_t[]", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
});

const RECTANGLE_LIST_T: BoxedDescriptor = t.boxed("cairo_rectangle_list_t", {
    ownership: "full",
    sharedLibrary: CAIRO_LIBRARY,
    freeFnName: "cairo_rectangle_list_destroy",
    size: 24,
});

const GLYPH_T: BoxedDescriptor = t.boxed("cairo_glyph_t", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
    size: 24,
});

const TEXT_CLUSTER_T: BoxedDescriptor = t.boxed("cairo_text_cluster_t", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
    size: 8,
});

const TEXT_EXTENTS_T: BoxedDescriptor = t.boxed("cairo_text_extents_t", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
    size: 48,
});

const FONT_EXTENTS_T: BoxedDescriptor = t.boxed("cairo_font_extents_t", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
    size: 40,
});

const PATH_T: BoxedDescriptor = t.boxed("cairo_path_t", {
    ownership: "borrowed",
    sharedLibrary: CAIRO_LIBRARY,
    freeFnName: "cairo_path_destroy",
    size: 24,
});

const PATH_FULL_T: BoxedDescriptor = { ...PATH_T, ownership: "full" };

const CLOSURE_T: BoxedDescriptor = t.boxed("GClosure", {
    ownership: "borrowed",
    sharedLibrary: GOBJECT_LIBRARY,
    getTypeFnName: "g_closure_get_type",
    size: 40,
});

const CLOSURE_FULL_T: BoxedDescriptor = { ...CLOSURE_T, ownership: "full" };

const DOUBLE_BUFFER_T: BoxedDescriptor = t.boxed("double[]", { ownership: "borrowed", sharedLibrary: CAIRO_LIBRARY });

const bindCairo = (symbol: string, args: Descriptor[], returns: Descriptor): BoundFunction =>
    t.bind(CAIRO_LIBRARY, symbol, args, returns);

const cairoGType = (typeSymbol: string): bigint => resolveType(CAIRO_GOBJECT_LIBRARY, typeSymbol);

/** A native buffer of fixed-size records, with the number of records it holds. */
type RecordBuffer = { buffer: ExternalObject<Handle>; count: number };

/**
 * Writes the items of a list, read once, into a new buffer of `size`-byte records. The count to pass cairo with the
 * buffer is the one returned beside it, never a length read from the list again.
 */
const recordBuffer = <T>(
    items: Iterable<T>,
    size: number,
    write: (buffer: ExternalObject<Handle>, offset: number, item: T) => void,
): RecordBuffer => {
    const records = [...items];
    const buffer = alloc(records.length * size);

    for (const [index, item] of records.entries()) {
        write(buffer, index * size, item);
    }

    return { buffer, count: records.length };
};

export {
    bindCairo,
    type BoundFunction,
    cairoGType,
    CLOSURE_FULL_T,
    CLOSURE_T,
    CONTEXT_FULL_T,
    CONTEXT_T,
    DEVICE_T,
    DOUBLE_BUFFER_T,
    FONT_EXTENTS_T,
    FONT_FACE_FULL_T,
    FONT_FACE_T,
    FONT_OPTIONS_FULL_T,
    FONT_OPTIONS_T,
    GLYPH_T,
    GOBJECT_LIBRARY,
    MATRIX_T,
    PATH_FULL_T,
    PATH_T,
    PATTERN_FULL_T,
    PATTERN_T,
    RECTANGLE_INT_ARRAY_T,
    RECTANGLE_INT_T,
    RECTANGLE_LIST_T,
    RECTANGLE_T,
    type RecordBuffer,
    recordBuffer,
    REGION_FULL_T,
    REGION_T,
    SCALED_FONT_FULL_T,
    SCALED_FONT_T,
    SURFACE_FULL_T,
    SURFACE_T,
    TEXT_CLUSTER_T,
    TEXT_EXTENTS_T,
};
