import {
    Content,
    Context,
    Device,
    DeviceType,
    Format,
    ImageSurface,
    PDF_OUTLINE_ROOT,
    PdfMetadata,
    PdfOutlineFlags,
    PdfSurface,
    PdfVersion,
    PsLevel,
    PsSurface,
    RecordingSurface,
    Status,
    Surface,
    SurfaceType,
    SvgSurface,
    SvgUnit,
    SvgVersion,
} from "@gtkx/cairo";
import { alloc, type ExternalObject, getHandle, type Handle, read, t, wrapHandle } from "@gtkx/runtime/internal";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

type Constructor<T> = abstract new (...args: never[]) => T;

const outputDir = mkdtempSync(join(tmpdir(), "gtkx-cairo-surface-"));
const WORKSPACE_LOADER = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

const createImage = (width = 4, height = 4): ImageSurface => new ImageSurface(Format.ARGB32, width, height);

const asInstance = <T>(value: unknown, cls: Constructor<T>): T => {
    if (value instanceof cls) {
        return value;
    }

    throw new TypeError(`Expected an instance of ${cls.name}`);
};

const dimensions = (surface: Surface): number[] => {
    const image = asInstance(surface, ImageSurface);

    return [image.getWidth(), image.getHeight()];
};

afterAll(() => {
    rmSync(outputDir, { recursive: true, force: true });
});

describe("Surface (context targets)", () => {
    it("returns a managed device from a native backend surface", () => {
        const deviceType = t.boxed("CairoDevice", {
            ownership: "borrowed",
            sharedLibrary: "libcairo-gobject.so.2",
            getTypeFnName: "cairo_gobject_device_get_type",
        });

        const surfaceType = t.boxed("CairoSurface", {
            ownership: "borrowed",
            sharedLibrary: "libcairo-gobject.so.2",
            getTypeFnName: "cairo_gobject_surface_get_type",
        });

        const createDevice = t.bind("libcairo.so.2", "cairo_script_create", [t.string()], {
            ...deviceType,
            ownership: "full",
        });

        const createSurface = t.bind(
            "libcairo.so.2",
            "cairo_script_surface_create_for_target",
            [deviceType, surfaceType],
            { ...surfaceType, ownership: "full" },
        );

        const handle = createDevice(join(outputDir, "drawing.trace")) as ExternalObject<Handle>;
        const image = createImage();
        const surface = wrapHandle(createSurface(handle, getHandle(image)) as ExternalObject<Handle>, Surface);
        const device = asInstance(surface.getDevice(), Device);
        expect(device.getType()).toBe(DeviceType.SCRIPT);
        expect(device.status()).toBe(Status.SUCCESS);
        expect(device.getReferenceCount()).toBeGreaterThan(0);
        const ctx = Context.create(surface);
        ctx.setSourceRgb(1, 0, 0);
        ctx.paint();
        ctx.tagBegin("Link", "uri='https://gtkx.dev'");
        ctx.rectangle(0, 0, 1, 1);
        ctx.fill();
        ctx.tagEnd("Link");
        expect(ctx.status()).toBe(Status.SUCCESS);
        device.flush();
        expect(image.getData().slice(0, 4)).toEqual(new Uint8Array([0, 0, 255, 255]));
        surface.finish();
        device.finish();
    });

    it("returns no device for an image surface", () => {
        expect(createImage().getDevice()).toBeNull();
    });

    it("wraps the target of a context as the concrete image surface class", () => {
        const target = Context.create(createImage(4, 6)).getTarget();
        expect(target).toBeInstanceOf(ImageSurface);
        expect(target).toBeInstanceOf(Surface);
        expect(dimensions(target)).toEqual([4, 6]);
        expect(asInstance(target, ImageSurface).getFormat()).toBe(Format.ARGB32);
    });

    it("wraps the target of a context as the concrete recording surface class", () => {
        const ctx = Context.create(new RecordingSurface(Content.COLOR_ALPHA));
        ctx.rectangle(1, 2, 3, 4);
        ctx.fill();
        const target = ctx.getTarget();
        expect(target).toBeInstanceOf(RecordingSurface);
        expect(asInstance(target, RecordingSurface).inkExtents()).toEqual({ x0: 1, y0: 2, width: 3, height: 4 });
    });

    it("wraps the group target of a context as a surface", () => {
        const ctx = Context.create(createImage());
        ctx.pushGroup();
        const group = ctx.getGroupTarget();
        expect(group).toBeInstanceOf(Surface);
        expect(group).not.toBe(ctx.getTarget());
        ctx.popGroupToSource();
        expect(ctx.getGroupTarget()).toBeInstanceOf(ImageSurface);
    });
});

describe("Surface (statics)", () => {
    it("wraps similar surfaces as image surfaces", () => {
        const image = createImage();
        const similar = Surface.createSimilar(image, Content.COLOR_ALPHA, 2, 3);
        const similarImage = Surface.createSimilarImage(image, Format.RGB24, 5, 7);
        expect(similar).toBeInstanceOf(ImageSurface);
        expect(similarImage).toBeInstanceOf(ImageSurface);
        expect(dimensions(similar)).toEqual([2, 3]);
        expect(dimensions(similarImage)).toEqual([5, 7]);
        expect(asInstance(similarImage, ImageSurface).getFormat()).toBe(Format.RGB24);
    });

    it("wraps a sub-surface as the class of the type cairo reports for it", () => {
        const sub = Surface.createForRectangle(createImage(), 1, 1, 2, 3);
        expect(sub).toBeInstanceOf(Surface);
        expect(sub.status()).toBe(Status.SUCCESS);
        expect(sub.getType()).toBe(SurfaceType.IMAGE);
        expect(sub).toBeInstanceOf(ImageSurface);
        expect(sub.getContent()).toBe(Content.COLOR_ALPHA);
    });
});

describe("ImageSurface", () => {
    it("round-trips an image through a PNG file", () => {
        const path = join(outputDir, "round-trip.png");
        const image = createImage(3, 2);
        const ctx = Context.create(image);
        ctx.setSourceRgb(0, 1, 0);
        ctx.paint();
        expect(image.writeToPng(path)).toBe(Status.SUCCESS);
        const loaded = ImageSurface.createFromPng(path);
        expect(loaded).toBeInstanceOf(ImageSurface);
        expect(loaded.status()).toBe(Status.SUCCESS);
        expect(dimensions(loaded)).toEqual([3, 2]);
        const [blue, green, red] = loaded.getData();
        expect([red, green, blue]).toEqual([0, 255, 0]);
    });

    it("round-trips an image through a PNG stream", () => {
        const image = createImage(3, 2);
        const ctx = Context.create(image);
        ctx.setSourceRgb(0, 1, 0);
        ctx.paint();
        const chunks: Uint8Array[] = [];
        expect(image.writeToPngStream((chunk) => chunks.push(chunk))).toBe(Status.SUCCESS);
        const path = join(outputDir, "stream.png");
        writeFileSync(path, Buffer.concat(chunks));
        const loaded = ImageSurface.createFromPng(path);
        expect(dimensions(loaded)).toEqual([3, 2]);
        expect(loaded.getData()).toEqual(image.getData());
    });

    it("throws the error of a PNG stream's write function, which is not called again", () => {
        let calls = 0;

        expect(() =>
            createImage().writeToPngStream(() => {
                calls += 1;
                throw new RangeError("full");
            }),
        ).toThrow(RangeError);

        expect(calls).toBe(1);
    });

    it("can be marked dirty once a recording used it as a source", () => {
        const image = createImage();
        const cr = Context.create(new RecordingSurface(Content.COLOR_ALPHA));
        cr.setSourceSurface(image, 0, 0);
        cr.paint();
        image.markDirty();
        cr.setSourceSurface(image, 0, 0);
        cr.paint();
        image.markDirtyRectangle(0, 0, 1, 1);
        expect(image.status()).toBe(Status.SUCCESS);
    });

    it("exposes device offset, scale and fallback resolution", () => {
        const image = ImageSurface.create(Format.ARGB32, 2, 2);
        image.setDeviceOffset(1.5, 2.5);
        image.setDeviceScale(2, 3);
        image.setFallbackResolution(72, 96);
        expect(image.getDeviceOffset()).toEqual({ xOffset: 1.5, yOffset: 2.5 });
        expect(image.getDeviceScale()).toEqual({ xScale: 2, yScale: 3 });
        expect(image.getFallbackResolution()).toEqual({ xPixelsPerInch: 72, yPixelsPerInch: 96 });
        image.markDirtyRectangle(0, 0, 1, 1);
        image.copyPage();
        image.showPage();
        expect(image.status()).toBe(Status.SUCCESS);
        expect(image.hasShowTextGlyphs()).toBe(false);
        expect(image.supportsMimeType("image/png")).toBe(false);
    });

    it("throws when loading a missing PNG file", () => {
        expect(() => ImageSurface.createFromPng(join(outputDir, "missing.png"))).toThrow();
    });

    it("returns no data for an empty image surface", () => {
        expect(createImage(0, 0).getData()).toHaveLength(0);
    });

    it("throws from getData once the surface is finished", () => {
        const surface = createImage(2, 2);
        surface.finish();
        expect(() => surface.getData()).toThrow();
    });

    it("throws from getData once another wrapper of the same surface finishes it", () => {
        const surface = createImage(2, 2);
        Context.create(surface).getTarget().finish();
        expect(() => surface.getData()).toThrow();
    });

    it("throws from getData once a large surface is finished, in a process of its own", () => {
        const script = [
            'import { Format, ImageSurface } from "@gtkx/cairo";',
            "const surface = new ImageSurface(Format.ARGB32, 2048, 2048);",
            "surface.finish();",
            "try { surface.getData(); } catch { process.exit(0); }",
            "process.exit(1);",
        ].join("\n");

        const child = spawnSync(
            process.execPath,
            [...process.execArgv, "--import", WORKSPACE_LOADER, "--input-type=module", "--eval", script],
            { encoding: "utf8", timeout: 60_000 },
        );

        expect({ status: child.status, signal: child.signal }).toEqual({ status: 0, signal: null });
    });

    it("copies pixels independently of the source surface", () => {
        const image = createImage(2, 2);
        const ctx = Context.create(image);
        ctx.setSourceRgb(1, 0, 0);
        ctx.paint();
        const data = image.getData();
        data.fill(0);
        expect(image.getData().slice(0, 4)).toEqual(new Uint8Array([0, 0, 255, 255]));
        ctx.setSourceRgb(0, 1, 0);
        ctx.paint();
        expect(data.every((byte) => byte === 0)).toBe(true);
        expect(image.getData().slice(0, 4)).toEqual(new Uint8Array([0, 255, 0, 255]));
    });

    it("includes row padding in alpha-only pixel data", () => {
        const image = new ImageSurface(Format.A8, 3, 2);
        const ctx = Context.create(image);
        ctx.setSourceRgba(0, 0, 0, 1);
        ctx.paint();
        const data = image.getData();
        expect(image.getStride()).toBe(4);
        expect(data).toHaveLength(8);
        expect(data.slice(0, 3)).toEqual(new Uint8Array([255, 255, 255]));
        expect(data.slice(4, 7)).toEqual(new Uint8Array([255, 255, 255]));
    });

    it.each([Format.RGB96F, Format.RGBA128F])("paints a floating-point image format %i", (format) => {
        const image = new ImageSurface(format, 1, 1);
        const ctx = Context.create(image);
        ctx.setSourceRgba(0.25, 0.5, 1, 1);
        ctx.paint();
        expect(image.getFormat()).toBe(format);
        const data = image.getData();
        const channels = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
        expect(channels[0]).toBeCloseTo(0.25);
        expect(channels[1]).toBeCloseTo(0.5);
        expect(channels[2]).toBeCloseTo(1);
    });
});

describe("ImageSurface.setData", () => {
    const paintOnto = (source: Surface, width: number, height: number): number[] => {
        const target = new ImageSurface(Format.ARGB32, width, height);
        using cr = Context.create(target);
        cr.setSourceSurface(source, 0, 0);
        cr.paint();

        return Array.from(target.getData());
    };

    it("writes premultiplied ARGB32 pixels that getData and painting show", () => {
        const surface = new ImageSurface(Format.ARGB32, 2, 1);
        const pixels = [0, 0, 255, 255, 0, 64, 0, 128];
        surface.setData(new Uint8Array(pixels));
        expect(Array.from(surface.getData())).toEqual(pixels);
        expect(paintOnto(surface, 2, 1)).toEqual(pixels);
    });

    it("takes the bytes getData returns, so a read, change and write round-trips", () => {
        const surface = createImage(3, 2);
        const data = surface.getData();
        data.set([255, 255, 255, 255], 4 * 4);
        surface.setData(data);
        expect(surface.getData()).toEqual(data);
    });

    it("ignores the unused byte of RGB24 pixels", () => {
        const surface = new ImageSurface(Format.RGB24, 3, 1);
        surface.setData(new Uint8Array([10, 20, 30, 0, 40, 50, 60, 0, 70, 80, 90, 0]));
        expect(paintOnto(surface, 3, 1)).toEqual([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255]);
    });

    it("reads A8 rows at the surface's stride, skipping their padding", () => {
        const surface = new ImageSurface(Format.A8, 3, 2);
        expect(surface.getStride()).toBe(4);
        surface.setData(new Uint8Array([10, 20, 30, 99, 40, 50, 60, 99]));
        const target = new ImageSurface(Format.A8, 3, 2);
        const cr = Context.create(target);
        cr.setSourceRgba(0, 0, 0, 1);
        cr.maskSurface(surface, 0, 0);
        expect(Array.from(target.getData())).toEqual([10, 20, 30, 0, 40, 50, 60, 0]);
    });

    it("leaves a recording made earlier with the old pixels", () => {
        const surface = new ImageSurface(Format.ARGB32, 1, 1);
        surface.setData(new Uint8Array([0, 0, 255, 255]));
        const recording = new RecordingSurface(Content.COLOR_ALPHA);
        const cr = Context.create(recording);
        cr.setSourceSurface(surface, 0, 0);
        cr.paint();
        surface.setData(new Uint8Array([255, 0, 0, 255]));
        expect(paintOnto(recording, 1, 1)).toEqual([0, 0, 255, 255]);
        expect(paintOnto(surface, 1, 1)).toEqual([255, 0, 0, 255]);
    });

    it("writes into the surface a context reports as its target", () => {
        const target = Context.create(createImage(1, 1)).getTarget();
        asInstance(target, ImageSurface).setData(new Uint8Array([0, 255, 0, 255]));
        expect(paintOnto(target, 1, 1)).toEqual([0, 255, 0, 255]);
    });

    it("writes into foreign memory an image surface wraps", () => {
        const createForData = t.bind(
            "libcairo.so.2",
            "cairo_image_surface_create_for_data",
            [t.buffer, t.int32, t.int32, t.int32, t.int32],
            t.boxed("CairoSurface", {
                ownership: "full",
                sharedLibrary: "libcairo-gobject.so.2",
                getTypeFnName: "cairo_gobject_surface_get_type",
            }),
        );

        const memory = alloc(8);
        const handle = createForData(memory, Format.ARGB32, 2, 1, 8) as ExternalObject<Handle>;
        const surface = asInstance(wrapHandle(handle, Surface), ImageSurface);
        surface.setData(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]));

        expect(Array.from({ length: 8 }, (_, index) => read(memory, t.uint8, index))).toEqual([
            1, 2, 3, 255, 4, 5, 6, 255,
        ]);

        surface.finish();
        expect(() => surface.setData(new Uint8Array(8))).toThrow();
    });

    it.each([
        ["too short", 7],
        ["too long", 9],
        ["empty", 0],
    ])("throws when the data is %s", (_name, length) => {
        const surface = new ImageSurface(Format.ARGB32, 2, 1);
        expect(() => surface.setData(new Uint8Array(length))).toThrow();
        expect(Array.from(surface.getData())).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    });

    it("throws once the surface is finished", () => {
        const surface = createImage(2, 2);
        surface.finish();
        expect(() => surface.setData(new Uint8Array(16))).toThrow();
    });

    it("throws once another wrapper of the same surface finishes it", () => {
        const surface = createImage(2, 2);
        Context.create(surface).getTarget().finish();
        expect(() => surface.setData(new Uint8Array(16))).toThrow();
    });
});

describe("Surface.setMimeData", () => {
    const createJpegHeader = (): Uint8Array =>
        new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 2, 0, 2, 1, 1, 0x11, 0, 0xff, 0xd9]);

    const createPhoto = (): ImageSurface => {
        const photo = createImage(2, 2);
        photo.setMimeData("image/jpeg", createJpegHeader());

        return photo;
    };

    const embedsJpeg = (photo: Surface): boolean => {
        const chunks: Uint8Array[] = [];
        const pdf = PdfSurface.createForStream((chunk) => chunks.push(chunk), 2, 2);
        const cr = Context.create(pdf);
        cr.setSourceSurface(photo, 0, 0);
        cr.paint();
        pdf.finish();

        return Buffer.concat(chunks).includes(createJpegHeader());
    };

    it("embeds a copy of the bytes in a PDF that paints the surface", () => {
        const photo = createImage(2, 2);
        const jpeg = createJpegHeader();
        photo.setMimeData("image/jpeg", jpeg);
        jpeg.fill(0);
        expect(embedsJpeg(photo)).toBe(true);
        expect(embedsJpeg(createImage(2, 2))).toBe(false);
    });

    it.each<[string, (photo: ImageSurface) => void]>([
        ["setData", (photo) => photo.setData(photo.getData().fill(255))],
        ["markDirty", (photo) => photo.markDirty()],
        ["markDirtyRectangle", (photo) => photo.markDirtyRectangle(0, 0, 1, 1)],
        ["drawing", (photo) => Context.create(photo).paint()],
    ])("drops the bytes once %s changes the pixels", (_name, change) => {
        const photo = createPhoto();
        change(photo);
        expect(photo.status()).toBe(Status.SUCCESS);
        expect(embedsJpeg(photo)).toBe(false);
    });

    it("throws once the surface is finished", () => {
        const photo = createImage(2, 2);
        photo.finish();
        expect(() => photo.setMimeData("image/jpeg", createJpegHeader())).toThrow();
    });
});

describe("ImageSurface pixel memory", () => {
    const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

    it.each([
        ["the constructor", () => new ImageSurface(Format.ARGB32, 1024, 1024)],
        ["create", () => ImageSurface.create(Format.ARGB32, 1024, 1024)],
        ["createSimilarImage", () => Surface.createSimilarImage(createImage(), Format.ARGB32, 1024, 1024)],
        ["createSimilar", () => Surface.createSimilar(createImage(), Content.COLOR_ALPHA, 1024, 1024)],
    ])("lets the garbage collector keep pace with image surfaces from %s", async (_name, create) => {
        const released = { count: 0 };

        const registry = new FinalizationRegistry(() => {
            released.count += 1;
        });

        for (let frame = 0; frame < 256 && released.count === 0; frame++) {
            registry.register(create(), frame);
            await nextTurn();
        }

        expect(released.count).toBeGreaterThan(0);
    });
});

describe("PdfSurface, PsSurface and SvgSurface", () => {
    const VECTOR_SURFACES = [
        {
            name: "PdfSurface",
            cls: PdfSurface,
            type: SurfaceType.PDF,
            file: "drawing.pdf",
            document: /^%PDF-1\.7\n[^]*%%EOF\n$/,
        },
        {
            name: "PsSurface",
            cls: PsSurface,
            type: SurfaceType.PS,
            file: "drawing.ps",
            document: /^%!PS-Adobe-3\.0\n[^]*%%EOF\n$/,
        },
        {
            name: "SvgSurface",
            cls: SvgSurface,
            type: SurfaceType.SVG,
            file: "drawing.svg",
            document: /^<\?xml [^>]*>\s*<svg [^]*<\/svg>\n$/,
        },
    ];

    const drawing = (cr: Context): void => {
        cr.setSourceRgb(0.9, 0.3, 0.2);
        cr.rectangle(20, 20, 160, 60);
        cr.fill();
    };

    const readText = (path: string): string => readFileSync(path, "latin1");

    it.each(VECTOR_SURFACES)(
        "$name writes what one drawing routine draws to a file",
        ({ cls, type, file, document }) => {
            const path = join(outputDir, file);
            const surface = new cls(path, 200, 100);
            const cr = Context.create(surface);
            drawing(cr);
            expect(cr.getTarget()).toBeInstanceOf(cls);
            surface.finish();
            expect(surface.getType()).toBe(type);
            expect(readText(path)).toMatch(document);
        },
    );

    it.each(VECTOR_SURFACES)("$name creates the same surface through its static", ({ cls, type, file }) => {
        const surface = cls.create(join(outputDir, `static-${file}`), 10, 10);
        expect(surface).toBeInstanceOf(cls);
        expect(surface.getType()).toBe(type);
    });

    it.each(VECTOR_SURFACES)("$name throws when its file cannot be created", ({ cls, file }) => {
        expect(() => new cls(join(outputDir, "missing", file), 10, 10)).toThrow();
    });

    it.each(VECTOR_SURFACES)("$name throws from finish when its file cannot be written", ({ cls }) => {
        const surface = new cls("/dev/full", 10, 10);
        drawing(Context.create(surface));

        expect(() => {
            surface.finish();
        }).toThrow();

        expect(surface.status()).toBe(Status.WRITE_ERROR);
    });

    it.each(VECTOR_SURFACES)("$name passes a stream what it would write to a file", ({ cls, type, document }) => {
        const chunks: Uint8Array[] = [];
        const surface = cls.createForStream((chunk) => chunks.push(chunk), 200, 100);
        expect(surface).toBeInstanceOf(cls);
        expect(surface.getType()).toBe(type);
        drawing(Context.create(surface));
        surface.finish();
        expect(Buffer.concat(chunks).toString("latin1")).toMatch(document);
    });

    it.each(VECTOR_SURFACES)("$name throws the error of its write function from finish", ({ cls }) => {
        let calls = 0;

        const surface = cls.createForStream(
            () => {
                calls += 1;
                throw new RangeError("full");
            },
            10,
            10,
        );

        drawing(Context.create(surface));

        expect(() => {
            surface.finish();
        }).toThrow(RangeError);

        expect(surface.status()).toBe(Status.WRITE_ERROR);
        expect(calls).toBe(1);
    });

    it("exits cleanly while a stream is unfinished", () => {
        const script = [
            'import { PdfSurface, PsSurface, SvgSurface } from "@gtkx/cairo";',
            "globalThis.surfaces = [PdfSurface, PsSurface, SvgSurface].map((cls) => cls.createForStream(() => {}, 10, 10));",
        ].join("\n");

        const child = spawnSync(
            process.execPath,
            [...process.execArgv, "--import", WORKSPACE_LOADER, "--input-type=module", "--eval", script],
            { encoding: "utf8", timeout: 60_000 },
        );

        expect({ status: child.status, signal: child.signal }).toEqual({ status: 0, signal: null });
    });

    it("writes a PDF page per page drawn, each at the size set before drawing on it", () => {
        const path = join(outputDir, "pages.pdf");
        const surface = new PdfSurface(path, 200, 100);
        surface.restrictToVersion(PdfVersion.VERSION_1_4);
        const cr = Context.create(surface);
        drawing(cr);
        cr.showPage();
        surface.setSize(300, 150);
        drawing(cr);
        cr.copyPage();
        drawing(cr);
        surface.finish();
        const text = readText(path);
        expect(text).toMatch(/^%PDF-1\.4\n/);
        expect(text.match(/\/Type \/Page\b/g)).toHaveLength(3);

        expect(text.match(/\/MediaBox \[[^\]]*\]/g)).toEqual([
            "/MediaBox [ 0 0 200 100 ]",
            "/MediaBox [ 0 0 300 150 ]",
            "/MediaBox [ 0 0 300 150 ]",
        ]);
    });

    it("writes PDF metadata, page labels, thumbnails and outline entries", () => {
        const path = join(outputDir, "metadata.pdf");
        const surface = new PdfSurface(path, 200, 100);
        surface.restrictToVersion(PdfVersion.VERSION_1_4);
        surface.setMetadata(PdfMetadata.TITLE, "Quarterly report");
        surface.setMetadata(PdfMetadata.CREATE_DATE, "2026-12-11T09:30:00Z");
        surface.setCustomMetadata("Project", "GTKX");
        surface.setPageLabel("cover");
        surface.setThumbnailSize(32, 16);
        const cr = Context.create(surface);
        drawing(cr);
        cr.showPage();
        const summary = surface.addOutline(PDF_OUTLINE_ROOT, "Summary", "page=2", PdfOutlineFlags.BOLD);
        surface.addOutline(summary, "Details", "page=2", PdfOutlineFlags.OPEN | PdfOutlineFlags.ITALIC);
        drawing(cr);
        surface.finish();
        const text = readText(path);
        expect(summary).toBeGreaterThan(PDF_OUTLINE_ROOT);

        for (const entry of [
            "/Title (Quarterly report)",
            "/CreationDate (20261211093000Z)",
            "/Project (GTKX)",
            "/P (cover)",
            "/Thumb",
            "/Title (Summary)",
            "/Title (Details)",
        ]) {
            expect(text).toContain(entry);
        }
    });

    it("writes PostScript pages at the language level and page sizes asked for", () => {
        const path = join(outputDir, "pages.ps");
        const surface = new PsSurface(path, 200, 100);
        surface.restrictToLevel(PsLevel.LEVEL_2);
        surface.dscComment("%%Title: Report");
        surface.dscBeginSetup();
        surface.dscComment("%%IncludeFeature: *Duplex DuplexNoTumble");
        surface.dscBeginPageSetup();
        surface.dscComment("%%IncludeFeature: *PageSize A4");
        const cr = Context.create(surface);
        drawing(cr);
        cr.showPage();
        surface.setSize(300, 150);
        drawing(cr);
        surface.finish();
        const text = readText(path);
        expect(text).toMatch(/^%%LanguageLevel: 2$/m);
        expect(text).toMatch(/^%%Title: Report$/m);
        expect(text).toMatch(/^%%BeginSetup\n%%IncludeFeature: \*Duplex DuplexNoTumble\n%%EndSetup$/m);
        expect(text).toMatch(/^%%BeginPageSetup\n%%IncludeFeature: \*PageSize A4$/m);
        expect(text.match(/^%%Page: /gm)).toHaveLength(2);
        expect(text.match(/^%%PageMedia: .*$/gm)).toEqual(["%%PageMedia: 71x35mm", "%%PageMedia: 106x53mm"]);
    });

    it("writes Encapsulated PostScript once EPS is set", () => {
        const path = join(outputDir, "figure.eps");
        const surface = new PsSurface(path, 200, 100);
        expect(surface.getEps()).toBe(false);
        surface.setEps(true);
        expect(surface.getEps()).toBe(true);
        drawing(Context.create(surface));
        surface.finish();
        expect(readText(path)).toMatch(/^%!PS-Adobe-3\.0 EPSF-3\.0\n/);
    });

    it("writes an SVG document whose size is in the unit asked for", () => {
        const path = join(outputDir, "unit.svg");
        const surface = new SvgSurface(path, 200, 100);
        expect(surface.getDocumentUnit()).toBe(SvgUnit.USER);
        surface.restrictToVersion(SvgVersion.VERSION_1_1);
        surface.setDocumentUnit(SvgUnit.MM);
        expect(surface.getDocumentUnit()).toBe(SvgUnit.MM);
        drawing(Context.create(surface));
        surface.finish();
        expect(readText(path)).toMatch(/<svg [^>]*width="200mm" height="100mm"/);
    });

    it("lists and names the versions and levels each backend can restrict its output to", () => {
        expect(PdfSurface.getVersions()).toEqual([
            PdfVersion.VERSION_1_4,
            PdfVersion.VERSION_1_5,
            PdfVersion.VERSION_1_6,
            PdfVersion.VERSION_1_7,
        ]);

        expect(PdfSurface.getVersions().map((version) => PdfSurface.versionToString(version))).toEqual([
            "PDF 1.4",
            "PDF 1.5",
            "PDF 1.6",
            "PDF 1.7",
        ]);

        expect(PsSurface.getLevels()).toEqual([PsLevel.LEVEL_2, PsLevel.LEVEL_3]);

        expect(PsSurface.getLevels().map((level) => PsSurface.levelToString(level))).toEqual([
            "PS Level 2",
            "PS Level 3",
        ]);

        expect(SvgSurface.getVersions()).toEqual([SvgVersion.VERSION_1_1, SvgVersion.VERSION_1_2]);

        expect(SvgSurface.getVersions().map((version) => SvgSurface.versionToString(version))).toEqual([
            "SVG 1.1",
            "SVG 1.2",
        ]);
    });
});

describe("RecordingSurface", () => {
    it("creates recording surfaces through the constructor and the static", () => {
        const bounded = RecordingSurface.create(Content.COLOR, { x: 1, y: 2, width: 30, height: 40 });
        expect(bounded).toBeInstanceOf(RecordingSurface);
        expect(bounded.getExtents()).toEqual({ x: 1, y: 2, width: 30, height: 40 });
        expect(bounded.getContent()).toBe(Content.COLOR);
        expect(new RecordingSurface(Content.ALPHA).getType()).toBe(SurfaceType.RECORDING);
    });

    it("reports no extents for an unbounded recording surface", () => {
        const unbounded = new RecordingSurface(Content.COLOR_ALPHA);
        expect(unbounded.getExtents()).toBeNull();
        expect(unbounded.inkExtents()).toEqual({ x0: 0, y0: 0, width: 0, height: 0 });
    });
});
