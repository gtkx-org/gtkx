import * as HarfBuzz from "@gtkx/gi/harfbuzz";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const fontFile = execFileSync(resolveExecutable("fc-match"), ["--format=%{file}", "sans"], { encoding: "utf8" });
const face = HarfBuzz.faceCreate(HarfBuzz.blobCreateFromFile(fontFile), 0);

describe("HarfBuzz functions that add to a set the caller passes", () => {
    it("adds the code points a face covers", () => {
        const unicodes = HarfBuzz.setCreate();

        HarfBuzz.faceCollectUnicodes(face, unicodes);

        expect(HarfBuzz.setGetPopulation(unicodes)).toBeGreaterThan(0);
        expect(HarfBuzz.setHas(unicodes, 0x41)).toBe(1);
    });

    it("fills a map and skips the set the caller leaves out", () => {
        const mapping = HarfBuzz.mapCreate();

        HarfBuzz.faceCollectNominalGlyphMapping(face, mapping, null);

        expect(HarfBuzz.mapHas(mapping, 0x41)).toBe(1);
    });
});
