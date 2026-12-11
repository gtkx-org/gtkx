import {
    Context,
    FontFace,
    FontOptions,
    FontType,
    Format,
    FtFontFace,
    FtSynthesize,
    HintStyle,
    ImageSurface,
    LinearPattern,
    Pattern,
    PatternType,
    PdfSurface,
    PsSurface,
    RecordingSurface,
    Region,
    ScaledFont,
    Status,
    Surface,
    SurfaceType,
    SvgSurface,
} from "@gtkx/cairo";
import * as Gdk from "@gtkx/gi/gdk";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import * as PangoCairo from "@gtkx/gi/pangocairo";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

type SurfaceClass = abstract new (...args: never[]) => Surface;

const CONCRETE_SURFACE_CLASSES: Partial<Record<SurfaceType, SurfaceClass>> = {
    [SurfaceType.IMAGE]: ImageSurface,
    [SurfaceType.RECORDING]: RecordingSurface,
    [SurfaceType.PDF]: PdfSurface,
    [SurfaceType.PS]: PsSurface,
    [SurfaceType.SVG]: SvgSurface,
};

const snapshotContext = (): Context => new Gtk.Snapshot().appendCairo(new Graphene.Rect().init(0, 0, 8, 8));

const loadScaledFont = (): ScaledFont => {
    const fontMap = PangoCairo.FontMap.getDefault();
    const font = fontMap.createContext().loadFont(Pango.FontDescription.fromString("Sans 12"));

    if (!(font instanceof PangoCairo.Font)) {
        throw new TypeError("Expected the loaded font to implement PangoCairo.Font");
    }

    const scaledFont = font.getScaledFont();

    if (scaledFont === null) {
        throw new TypeError("Expected the loaded font to carry a scaled font");
    }

    return scaledFont;
};

describe("cairo values crossing the GI boundary", () => {
    it("wraps a snapshot's drawing context as Context and its target as the concrete surface class", () => {
        const cr = snapshotContext();
        expect(cr).toBeInstanceOf(Context);
        expect(cr.status()).toBe(Status.SUCCESS);
        const target = cr.getTarget();
        expect(target).toBeInstanceOf(Surface);
        expect(target).toBeInstanceOf(CONCRETE_SURFACE_CLASSES[target.getType()] ?? Surface);
    });

    it("releases a snapshot's drawing context and its hold on the recording surface at the end of a using block", () => {
        const snapshot = new Gtk.Snapshot();
        let target: Surface;
        let before: number;
        {
            using cr = snapshot.appendCairo(new Graphene.Rect().init(0, 0, 8, 8));
            target = cr.getTarget();
            before = target.getReferenceCount();
        }
        expect(target.getReferenceCount()).toBeLessThan(before);
        expect(snapshot.toNode()).toBeInstanceOf(Gsk.CairoNode);
    });

    it("wraps a region Gdk computes from a surface as Region", () => {
        const region = Gdk.cairoRegionCreateFromSurface(new ImageSurface(Format.ARGB32, 4, 4));
        expect(region).toBeInstanceOf(Region);
        expect(region.numRectangles()).toBeGreaterThanOrEqual(0);
    });

    it("wraps the source Gdk installs from a color as a solid pattern", () => {
        const cr = snapshotContext();
        Gdk.cairoSetSourceRgba(cr, new Gdk.RGBA({ red: 1, green: 0, blue: 0, alpha: 1 }));
        const source = cr.getSource();
        expect(source).toBeInstanceOf(Pattern);
        expect(source).not.toBeInstanceOf(LinearPattern);
        expect(source.getType()).toBe(PatternType.SOLID);
    });

    it("wraps a font loaded through PangoCairo as ScaledFont with a concrete font face", () => {
        const scaledFont = loadScaledFont();
        expect(scaledFont).toBeInstanceOf(ScaledFont);
        const expectedFaceClass = scaledFont.getType() === FontType.FT ? FtFontFace : FontFace;
        expect(scaledFont.getFontFace()).toBeInstanceOf(expectedFaceClass);
        const face = scaledFont.getFontFace();
        if (!(face instanceof FtFontFace)) {
            throw new TypeError("Expected the installed FreeType font backend");
        }
        const original = face.getSynthesize();
        try {
            face.setSynthesize(FtSynthesize.BOLD | FtSynthesize.OBLIQUE);
            expect(face.getSynthesize()).toBe(FtSynthesize.BOLD | FtSynthesize.OBLIQUE);
            face.unsetSynthesize(FtSynthesize.BOLD);
            expect(face.getSynthesize()).toBe(FtSynthesize.OBLIQUE);
        } finally {
            face.unsetSynthesize(FtSynthesize.BOLD | FtSynthesize.OBLIQUE);
            face.setSynthesize(original);
        }
    });

    it("backs two wrappers of one native surface by the same object", () => {
        const cr = snapshotContext();
        const first = cr.getTarget();
        const second = cr.getTarget();
        expect(first).toBeInstanceOf(Surface);
        expect(second).toBeInstanceOf(Surface);
        first.setDeviceOffset(3, 4);
        expect(second.getDeviceOffset()).toEqual({ xOffset: 3, yOffset: 4 });
    });
});

describe("PangoCairo text layout", () => {
    it("shares FontOptions and renders text through a Cairo context", () => {
        const surface = new ImageSurface(Format.ARGB32, 96, 32);
        const cr = Context.create(surface);
        const layout = PangoCairo.createLayout(cr);
        const options = FontOptions.create();
        options.setHintStyle(HintStyle.FULL);
        PangoCairo.contextSetFontOptions(layout.getContext(), options);
        layout.setFontDescription(Pango.FontDescription.fromString("Sans 16"));
        layout.setText("GTKX", -1);
        cr.setSourceRgb(1, 1, 1);
        PangoCairo.showLayout(cr, layout);
        const appliedOptions = PangoCairo.contextGetFontOptions(layout.getContext());
        expect(layout).toBeInstanceOf(Pango.Layout);
        expect(appliedOptions).toBeInstanceOf(FontOptions);
        expect(appliedOptions?.getHintStyle()).toBe(HintStyle.FULL);
        expect(surface.getData().some((byte) => byte !== 0)).toBe(true);
    });

    it("leaves the target unchanged for an empty layout", () => {
        const surface = new ImageSurface(Format.ARGB32, 8, 8);
        const cr = Context.create(surface);
        const layout = PangoCairo.createLayout(cr);
        const before = surface.getData();
        layout.setText("", -1);
        PangoCairo.showLayout(cr, layout);
        expect(surface.getData()).toEqual(before);
    });

    it("refuses to dispose a context that a running call is still drawing with", () => {
        const surface = new ImageSurface(Format.ARGB32, 32, 16);
        const cr = Context.create(surface);
        const layout = PangoCairo.createLayout(cr);
        const extent = new Pango.Rectangle({ x: 0, y: 0, width: 8 * Pango.SCALE, height: 8 * Pango.SCALE });
        const shape = Pango.attrShapeNew(extent, extent);
        shape.endIndex = 1;
        const attributes = new Pango.AttrList();
        attributes.insert(shape);
        layout.setText("x", -1);
        layout.setAttributes(attributes);
        const failures: string[] = [];
        PangoCairo.contextSetShapeRenderer(layout.getContext(), () => {
            try {
                cr[Symbol.dispose]();
            } catch (error) {
                failures.push(String(error));
            }
        });
        PangoCairo.showLayout(cr, layout);
        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain("still in progress");
        cr[Symbol.dispose]();
        expect(() => cr.paint()).toThrow(/released/);
    });
});

describe("generated bindings taking cairo values", () => {
    it("builds a GskPath from a copied cairo path", () => {
        const cr = snapshotContext();
        cr.rectangle(1, 1, 4, 4);
        const builder = Gsk.PathBuilder.new();
        builder.addCairoPath(cr.copyPathFlat());
        const [hasBounds, bounds] = builder.toPath().getBounds();
        expect(hasBounds).toBe(true);
        expect(bounds.getWidth()).toBe(4);
    });
});

describe("generated bindings returning cairo boxed values", () => {
    it("wraps a cairo node's draw context as Context and its surface as a recording surface", () => {
        const node = Gsk.CairoNode.new(new Graphene.Rect().init(0, 0, 10, 10));
        const cr = node.getDrawContext();
        expect(cr).toBeInstanceOf(Context);
        cr.setSourceRgb(1, 0, 0);
        cr.paint();
        expect(node.getSurface()).toBeInstanceOf(RecordingSurface);
    });
});

describe("GTK printing to cairo surfaces", () => {
    const outputDir = mkdtempSync(join(tmpdir(), "gtkx-cairo-print-"));

    afterAll(() => {
        rmSync(outputDir, { recursive: true, force: true });
    });

    it("wraps the target of a PDF export's print context as PdfSurface", () => {
        const path = join(outputDir, "export.pdf");
        const operation = new Gtk.PrintOperation({ exportFilename: path, nPages: 1 });
        const targets: Surface[] = [];
        operation.connect("draw-page", (context) => {
            targets.push(context.getCairoContext().getTarget());
        });
        operation.run(Gtk.PrintOperationAction.EXPORT, null);
        expect(targets).toHaveLength(1);
        expect(targets[0]).toBeInstanceOf(PdfSurface);
        expect(existsSync(path)).toBe(true);
    });
});
