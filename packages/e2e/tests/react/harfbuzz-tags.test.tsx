import * as HarfBuzz from "@gtkx/gi/harfbuzz";
import { describe, expect, it } from "vitest";

const tag = (text: string): HarfBuzz.tag_t => HarfBuzz.tagFromString(new TextEncoder().encode(text));

describe("HarfBuzz.otTagsToScriptAndLanguage", () => {
    it("returns the script and the language of OpenType tags", () => {
        const [script, language] = HarfBuzz.otTagsToScriptAndLanguage(tag("latn"), tag("DEU "));

        expect(script).toBe(HarfBuzz.scriptFromString(new TextEncoder().encode("Latn")));
        expect(language === null ? null : HarfBuzz.languageToString(language)).toBe("de");
    });

    it("returns null for the default language tag", () => {
        expect(HarfBuzz.otTagsToScriptAndLanguage(tag("latn"), tag("dflt"))[1]).toBeNull();
    });
});
