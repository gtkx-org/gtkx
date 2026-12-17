import type * as Pango from "@gtkx/gi/pango";
import * as Gtk from "@gtkx/gi/gtk";
import { describe, expect, it } from "vitest";

const firstLine = (text: string): Pango.LayoutLine => {
    const line = new Gtk.Label().createPangoLayout(text).getLineReadonly(0);
    if (line === null) {
        throw new Error("The layout has no line");
    }

    return line;
};

describe("Pango.LayoutLine.getXRanges", () => {
    it("returns the start and the end of a range", () => {
        const line = firstLine("abcdef");

        expect(line.getXRanges(1, 3)).toEqual([line.indexToX(1, false), line.indexToX(3, false)]);
    });

    it("returns every range of a selection that text direction splits", () => {
        const line = firstLine("abc אבג def");
        const ranges = line.getXRanges(0, 6);

        expect(ranges).toHaveLength(4);
        expect(ranges).toEqual(ranges.toSorted((a, b) => a - b));
    });
});
