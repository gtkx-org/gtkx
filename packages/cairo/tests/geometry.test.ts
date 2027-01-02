import {
    Context,
    Format,
    ImageSurface,
    Matrix,
    Path,
    RectangleInt,
    Region,
    RegionOverlap,
    Status,
    statusToString,
    version,
    versionString,
} from "@gtkx/cairo";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const WORKSPACE_LOADER = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

const regionOperations = [
    {
        name: "intersect",
        region: (a: Region, b: Region) => a.intersect(b),
        rectangle: (a: Region, b: RectangleInt) => a.intersectRectangle(b),
        points: [false, true, false],
    },
    {
        name: "subtract",
        region: (a: Region, b: Region) => a.subtract(b),
        rectangle: (a: Region, b: RectangleInt) => a.subtractRectangle(b),
        points: [true, false, false],
    },
    {
        name: "union",
        region: (a: Region, b: Region) => a.union(b),
        rectangle: (a: Region, b: RectangleInt) => a.unionRectangle(b),
        points: [true, true, true],
    },
    {
        name: "xor",
        region: (a: Region, b: Region) => a.xor(b),
        rectangle: (a: Region, b: RectangleInt) => a.xorRectangle(b),
        points: [true, false, true],
    },
];

describe("native region geometry", () => {
    it.each(regionOperations)("applies $name through both operand bindings", ({ region, rectangle, points }) => {
        const left = new RectangleInt({ x: 0, y: 0, width: 10, height: 10 });
        const right = new RectangleInt({ x: 5, y: 0, width: 10, height: 10 });
        const source = Region.forRectangle(left);
        const byRegion = source.copy();
        const byRectangle = Region.copy(source);
        region(byRegion, new Region(right));
        rectangle(byRectangle, right);
        expect(byRegion.equal(byRectangle)).toBe(true);
        expect([2, 7, 12].map((x) => byRegion.containsPoint(x, 5))).toEqual(points);
        expect(byRegion.status()).toBe(Status.SUCCESS);
        expect(source.containsRectangle(left)).toBe(RegionOverlap.IN);
        expect(source.containsRectangle(right)).toBe(RegionOverlap.PART);
        source.translate(20, 30);
        expect(source.getRectangle(0)).toMatchObject({ x: 20, y: 30, width: 10, height: 10 });
        expect(source.getExtents()).toMatchObject({ x: 20, y: 30, width: 10, height: 10 });
        expect(Region.empty().isEmpty()).toBe(true);
    });
});

describe("Region.getRectangle", () => {
    const twoRectangles = (): Region =>
        Region.createRectangles([
            { x: 0, y: 0, width: 10, height: 10 },
            { x: 20, y: 0, width: 5, height: 5 },
        ]);

    it("throws for a negative index", () => {
        expect(() => twoRectangles().getRectangle(-1)).toThrow();
    });

    it("returns the last rectangle and throws for the first index past it", () => {
        const region = twoRectangles();
        const count = region.numRectangles();
        expect(region.getRectangle(count - 1)).toMatchObject({ x: 0, y: 5, width: 10, height: 5 });
        expect(() => region.getRectangle(count)).toThrow();
    });

    it("throws for any index of an empty region", () => {
        expect(() => Region.empty().getRectangle(0)).toThrow();
    });

    it("throws for a very large index, in a process of its own", () => {
        const script = [
            'import { Region } from "@gtkx/cairo";',
            "const region = Region.createRectangles([{ x: 0, y: 0, width: 10, height: 10 }]);",
            "try { region.getRectangle(100_000_000); } catch { process.exit(0); }",
            "process.exit(1);",
        ].join("\n");

        const child = spawnSync(
            process.execPath,
            [...process.execArgv, "--import", WORKSPACE_LOADER, "--input-type=module", "--eval", script],
            { encoding: "utf8", timeout: 60_000 },
        );

        expect({ status: child.status, signal: child.signal }).toEqual({ status: 0, signal: null });
    });
});

it("composes native matrices and reverses the resulting transformation", () => {
    const scale = Matrix.initScale(2, 3);
    const translation = Matrix.initTranslate(4, 5);
    const combined = Matrix.multiply(scale, translation);
    const point = combined.transformPoint(2, 3);
    expect(point).toEqual({ x: 8, y: 14 });
    expect(combined.invert()).toBe(Status.SUCCESS);
    const restored = combined.transformPoint(point.x, point.y);
    expect(restored.x).toBeCloseTo(2);
    expect(restored.y).toBeCloseTo(3);
    const rotation = Matrix.initRotate(Math.PI / 2);
    expect(rotation.transformPoint(1, 0).y).toBeCloseTo(1);
    expect(new Matrix(0, 0, 0, 0, 0, 0).invert()).toBe(Status.INVALID_MATRIX);
});

it("copies curved and flattened paths as native Paths and appends them", () => {
    const context = new Context(new ImageSurface(Format.ARGB32, 16, 16));
    context.moveTo(1, 2);
    context.curveTo(2, 10, 10, 2, 12, 12);
    context.closePath();
    const path = context.copyPath();
    expect(path).toBeInstanceOf(Path);
    const segments = path.toData();
    expect(segments).toContainEqual({ type: "curveTo", x1: 2, y1: 10, x2: 10, y2: 2, x3: 12, y3: 12 });

    expect(
        context
            .copyPathFlat()
            .toData()
            .some((segment) => segment.type === "curveTo"),
    ).toBe(false);

    context.newPath();
    expect(context.copyPath().toData()).toEqual([]);
    context.appendPath(path);
    expect(context.copyPath().toData()).toEqual(segments);
    context.newPath();
    context.appendPath(segments);
    expect(context.copyPath().toData()).toEqual(segments);
});

it("reports the linked Cairo version and error descriptions", () => {
    const [major = 0, minor = 0, micro = 0] = versionString().split(".").map(Number);
    expect(version()).toBe(major * 10000 + minor * 100 + micro);
    expect(statusToString(Status.SUCCESS)).toMatch(/no error/i);
    expect(statusToString(Status.INVALID_MATRIX)).toMatch(/matrix/i);
});
