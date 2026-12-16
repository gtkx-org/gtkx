import { css, cx, injectGlobal } from "@gtkx/css";
import * as library from "@gtkx/css/library";
import { describe, expect, it } from "vitest";
import { probeMinWidth, probeStyle } from "./helpers/probe.js";

const RED = [1, 0, 0];
const BLUE = [0, 0, 1];

describe("library styles", () => {
    it("rank below the application's whatever their order and specificity", async () => {
        injectGlobal(".gtkx-library-earlier { min-width: 203px; }");
        const libraryClass = library.css({ minWidth: "10px" });
        library.injectGlobal("window label.gtkx-library-specific { min-width: 10px; }");
        const appClass = css({ minWidth: "205px" });

        expect(await probeMinWidth([libraryClass, "gtkx-library-earlier"])).toBe(203);
        expect(await probeMinWidth(["gtkx-library-specific", appClass])).toBe(205);
    });

    it("combine with application classes, which win where they conflict", async () => {
        const libraryClass = library.css({ color: "rgb(255, 0, 0)", minWidth: "10px" });
        const appClass = css({ minWidth: "207px" });

        for (const classNames of [cx(libraryClass, appClass), cx(appClass, libraryClass)]) {
            const style = await probeStyle({ classNames });
            expect(style.color).toEqual(RED);
            expect(style.minWidth).toBe(207);
        }

        const style = await probeStyle({ classNames: library.cx(libraryClass, appClass) });
        expect(style.color).toEqual(RED);
        expect(style.minWidth).toBe(207);
    });

    it("merge with each other where the later styles win", async () => {
        const first = library.css({ color: "rgb(255, 0, 0)", minWidth: "209px" });
        const second = library.css({ color: "rgb(0, 0, 255)" });
        const merged = library.cx(first, second);

        expect(merged).toHaveLength(1);
        const style = await probeStyle({ classNames: merged });
        expect(style.color).toEqual(BLUE);
        expect(style.minWidth).toBe(209);
    });

    it("include the declarations of a class interpolated from the application, and the reverse", async () => {
        const libraryClass = library.css({ minWidth: "211px" });
        const appClass = css({ minWidth: "213px" });

        expect(await probeMinWidth([css`${libraryClass}`])).toBe(211);
        expect(await probeMinWidth([library.css`${appClass}`])).toBe(213);
    });

    it("keep a rule of their own for the styles the application also passes", async () => {
        injectGlobal(".gtkx-library-shared { min-width: 215px; }");
        const libraryClass = library.css({ minWidth: "217px" });
        const appClass = css({ minWidth: "217px" });

        expect(libraryClass).not.toBe(appClass);
        expect(await probeMinWidth([libraryClass, "gtkx-library-shared"])).toBe(215);
        expect(await probeMinWidth([appClass, "gtkx-library-shared"])).toBe(217);
        expect(await probeMinWidth([libraryClass])).toBe(217);
    });
});
