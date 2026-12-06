import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import { describe, expect, it } from "vitest";

const point = (x: number, y: number): Graphene.Point => new Graphene.Point({ x, y });

const zoomAndPan = (zoom: number): Gsk.Transform =>
    new Gsk.Transform().translate(point(50, 40)).scale(zoom, zoom).translate(point(-50, -40)).translate(point(10, 0));

describe("chaining Gsk.Transform steps", () => {
    it("keeps the steps after one that reduces the transform to the identity", () => {
        expect(zoomAndPan(2).transformPoint(point(55, 40)).x).toBe(80);
        expect(zoomAndPan(1).transformPoint(point(55, 40)).x).toBe(65);
    });

    it("returns an identity transform from a step GTK reduces to nothing", () => {
        const identity = new Gsk.Transform().rotate(90).rotate(-90);

        expect(identity.getCategory()).toBe(Gsk.TransformCategory.IDENTITY);
        expect(identity.transformPoint(point(3, 4)).y).toBe(4);
    });

    it("returns null from invert for a transform that cannot be inverted", () => {
        expect(new Gsk.Transform().scale(0, 0).invert()).toBeNull();
    });
});
