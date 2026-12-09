import { alloc, type ExternalObject, type Handle, t } from "@gtkx/runtime/internal";
import { type RecordBuffer, recordBuffer } from "./lib.js";
import type { CairoGlyph, CairoTextCluster, FontExtents, TextExtents } from "./types.js";

const GLYPH_SIZE = 24;
const CLUSTER_SIZE = 8;
const TEXT_EXTENTS_SIZE = 48;
const FONT_EXTENTS_SIZE = 40;
const DOUBLE = t.fieldAt(t.float64);
const UINT64 = t.fieldAt(t.uint64);
const INT = t.fieldAt(t.int32);

const allocGlyphBuffer = (glyphs: CairoGlyph[]): RecordBuffer =>
    recordBuffer(glyphs, GLYPH_SIZE, (buffer, offset, glyph) => {
        UINT64.write(buffer, offset, glyph.index);
        DOUBLE.write(buffer, offset + 8, glyph.x);
        DOUBLE.write(buffer, offset + 16, glyph.y);
    });

const allocClusterBuffer = (clusters: CairoTextCluster[]): RecordBuffer =>
    recordBuffer(clusters, CLUSTER_SIZE, (buffer, offset, cluster) => {
        INT.write(buffer, offset, cluster.numBytes);
        INT.write(buffer, offset + 4, cluster.numGlyphs);
    });

const allocTextExtents = (): ExternalObject<Handle> => alloc(TEXT_EXTENTS_SIZE);
const allocFontExtents = (): ExternalObject<Handle> => alloc(FONT_EXTENTS_SIZE);

const readTextExtents = (handle: ExternalObject<Handle>): TextExtents => ({
    xBearing: DOUBLE.read(handle, 0) as number,
    yBearing: DOUBLE.read(handle, 8) as number,
    width: DOUBLE.read(handle, 16) as number,
    height: DOUBLE.read(handle, 24) as number,
    xAdvance: DOUBLE.read(handle, 32) as number,
    yAdvance: DOUBLE.read(handle, 40) as number,
});

const readFontExtents = (handle: ExternalObject<Handle>): FontExtents => ({
    ascent: DOUBLE.read(handle, 0) as number,
    descent: DOUBLE.read(handle, 8) as number,
    height: DOUBLE.read(handle, 16) as number,
    maxXAdvance: DOUBLE.read(handle, 24) as number,
    maxYAdvance: DOUBLE.read(handle, 32) as number,
});

export { allocClusterBuffer, allocFontExtents, allocGlyphBuffer, allocTextExtents, readFontExtents, readTextExtents };
