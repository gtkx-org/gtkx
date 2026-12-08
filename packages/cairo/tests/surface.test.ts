import {
    Content,
    Context,
    Device,
    DeviceType,
    Format,
    ImageSurface,
    RecordingSurface,
    Status,
    Surface,
    SurfaceType,
} from "@gtkx/cairo";
import { type ExternalObject, getHandle, type Handle, t, wrapHandle } from "@gtkx/runtime/internal";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

type Constructor<T> = abstract new (...args: never[]) => T;

const outputDir = mkdtempSync(join(tmpdir(), "gtkx-cairo-surface-"));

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
