import type { Point, Point3D, Vec3 } from "@gtkx/gi/graphene";
import { Transform } from "../gsk.js";

declare module "../gsk.js" {
    interface Transform {
        /**
         * Multiplies `this` with the matrix [ xx yx x0; xy yy y0; 0 0 1 ]. Returns an identity transform where
         * GTK returns `NULL` for one, so the next step needs no null check.
         *
         * @param xx the xx member
         * @param yx the yx member
         * @param xy the xy member
         * @param yy the yy member
         * @param dx the x0 member
         * @param dy the y0 member
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform().matrix2d(1, 0, 0, 1, 10, 0).scale(2, 2);
         */
        matrix2d(
            this: Transform | null,
            xx: number,
            yx: number,
            xy: number,
            yy: number,
            dx: number,
            dy: number,
        ): Transform;
        /**
         * Rotates `this` by an angle, in degrees clockwise, around the Z axis through the origin. Returns an
         * identity transform where GTK returns `NULL` for one, so the next step needs no null check.
         *
         * @param angle the rotation angle, in degrees (clockwise)
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform()
         *     .translate(new Graphene.Point({ x: 50, y: 40 }))
         *     .rotate(angle)
         *     .translate(new Graphene.Point({ x: -50, y: -40 }));
         */
        rotate(this: Transform | null, angle: number): Transform;
        /**
         * Rotates `this` by an angle, in degrees clockwise, around `axis`. Returns an identity transform where
         * GTK returns `NULL` for one, so the next step needs no null check.
         *
         * @param angle the rotation angle, in degrees (clockwise)
         * @param axis the rotation axis
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform().perspective(500).rotate3d(angle, Graphene.Vec3.yAxis());
         */
        rotate3d(this: Transform | null, angle: number, axis: Vec3): Transform;
        /**
         * Scales `this` in two dimensions. Returns an identity transform where GTK returns `NULL` for one, so the
         * next step needs no null check.
         *
         * @param factorX scaling factor on the X axis
         * @param factorY scaling factor on the Y axis
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform()
         *     .translate(new Graphene.Point({ x: 50, y: 40 }))
         *     .scale(zoom, zoom)
         *     .translate(new Graphene.Point({ x: -50, y: -40 }));
         */
        scale(this: Transform | null, factorX: number, factorY: number): Transform;
        /**
         * Scales `this` in three dimensions. Returns an identity transform where GTK returns `NULL` for one, so
         * the next step needs no null check.
         *
         * @param factorX scaling factor on the X axis
         * @param factorY scaling factor on the Y axis
         * @param factorZ scaling factor on the Z axis
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform().perspective(500).scale3d(zoom, zoom, 1);
         */
        scale3d(this: Transform | null, factorX: number, factorY: number, factorZ: number): Transform;
        /**
         * Skews `this` by angles, in degrees, on each axis. Returns an identity transform where GTK returns
         * `NULL` for one, so the next step needs no null check.
         *
         * @param skewX skew factor, in degrees, on the X axis
         * @param skewY skew factor, in degrees, on the Y axis
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform().skew(slant, 0).translate(new Graphene.Point({ x: 10, y: 0 }));
         */
        skew(this: Transform | null, skewX: number, skewY: number): Transform;
        /**
         * Applies the steps of `other` to `this`. Returns an identity transform where GTK returns `NULL` for
         * one, so the next step needs no null check.
         *
         * @param other transform to apply
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform().transform(view).translate(new Graphene.Point({ x: 10, y: 0 }));
         */
        transform(this: Transform | null, other: Transform | null): Transform;
        /**
         * Translates `this` in two dimensions. Returns an identity transform where GTK returns `NULL` for one,
         * so the next step needs no null check.
         *
         * @param point the point to translate the transform by
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform().translate(new Graphene.Point({ x: 10, y: 0 })).scale(2, 2);
         */
        translate(this: Transform | null, point: Point): Transform;
        /**
         * Translates `this` in three dimensions. Returns an identity transform where GTK returns `NULL` for one,
         * so the next step needs no null check.
         *
         * @param point the point to translate the transform by
         * @returns the new transform
         * @example
         * const t = new Gsk.Transform().translate3d(new Graphene.Point3D({ x: 0, y: 0, z: -50 })).perspective(500);
         */
        translate3d(this: Transform | null, point: Point3D): Transform;
    }
}

const CHAINING_METHODS = [
    "matrix2d",
    "rotate",
    "rotate3d",
    "scale",
    "scale3d",
    "skew",
    "transform",
    "translate",
    "translate3d",
] as const;

type ChainingMethod = (this: Transform | null, ...args: never[]) => Transform | null;

const transformPrototype: Record<(typeof CHAINING_METHODS)[number], ChainingMethod> = Transform.prototype;

for (const name of CHAINING_METHODS) {
    const method = transformPrototype[name];

    transformPrototype[name] = function (this: Transform | null, ...args: never[]): Transform {
        return method.apply(this, args) ?? new Transform();
    };
}
