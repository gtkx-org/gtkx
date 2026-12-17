import { t } from "@gtkx/runtime/internal";
import { LayoutLine } from "../pango.js";

/**
 * GIR gives the number of ranges as the length of the array, which holds two 32-bit integers for each: a start and an
 * end. The call reads each pair as one 64-bit integer, so that the length counts the elements.
 */
const getXRanges = t.fn("libpango-1.0.so.0", "pango_layout_line_get_x_ranges", () => ({
    args: [
        {
            type: t.boxed("PangoLayoutLine", {
                ownership: "borrowed",
                sharedLibrary: "libpango-1.0.so.0",
                getTypeFnName: "pango_layout_line_get_type",
            }),
            isRequired: true,
        },
        { type: t.int32, name: "startIndex" },
        { type: t.int32, name: "endIndex" },
        { type: t.sizedArray(t.bigint64, 4, "full"), direction: "out" },
        { type: t.int32, direction: "out", isConsumed: true },
    ],
    returns: t.void,
}));

LayoutLine.prototype.getXRanges = function (this: LayoutLine, startIndex: number, endIndex: number): number[] {
    const ranges = getXRanges(this, startIndex, endIndex) as bigint[];

    return Array.from(new Int32Array(BigInt64Array.from(ranges).buffer));
};
