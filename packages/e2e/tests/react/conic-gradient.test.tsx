import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox } from "@gtkx/jsx/gtk";
import { render, screen, screenshot } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { decodePng } from "../../../testing/tests/png-helpers.js";

type Pixel = number[];
type Drawing = { pixels: Pixel[]; pixelAt: (x: number, y: number) => Pixel };

const CHANNELS = 4;
const OPAQUE = 255;
const SIZE = 200;
const RADIUS = 90;
const DEGREES = 360;
const TOLERANCE = 5;

const draw = async (background: string, width: number, height: number): Promise<Drawing> => {
    await render(
        <GtkBox
            name={background}
            halign={Gtk.Align.START}
            valign={Gtk.Align.START}
            widthRequest={width}
            heightRequest={height}
            style={{ background }}
        />,
    );

    const image = decodePng((await screenshot(screen.getByName(background))).data);

    const pixels = Array.from({ length: image.width * image.height }, (_, index) => [
        ...image.pixels.subarray(index * CHANNELS, (index + 1) * CHANNELS),
    ]);

    return { pixels, pixelAt: (x, y) => pixels[Math.trunc(y) * image.width + Math.trunc(x)] ?? [] };
};

const getDifference = (pixel: Pixel, other: Pixel): number =>
    Math.max(...pixel.map((value, channel) => Math.abs(value - (other[channel] ?? 0))));

describe.runIf(future.v3UseGlitter)("a conic gradient", () => {
    it("fills the corners of a wide widget", async () => {
        const { pixels } = await draw("conic-gradient(red, blue)", SIZE, 140);
        expect(pixels).toHaveLength(SIZE * 140);
        expect(pixels.filter((pixel) => pixel[3] !== OPAQUE)).toEqual([]);
    });

    it("mixes its colors in another color space as a linear gradient does", async () => {
        const conic = await draw("conic-gradient(in oklab, red, blue)", SIZE, SIZE);
        const linear = await draw("linear-gradient(to right in oklab, red, blue)", DEGREES, 1);
        const differences: number[] = [];

        for (let degrees = 5; degrees < DEGREES; degrees += 5) {
            const angle = ((degrees + 0.5 - 90) * Math.PI) / 180;
            const pixel = conic.pixelAt(SIZE / 2 + RADIUS * Math.cos(angle), SIZE / 2 + RADIUS * Math.sin(angle));
            differences.push(getDifference(linear.pixelAt(degrees, 0), pixel));
        }

        expect(Math.max(...differences)).toBeLessThanOrEqual(TOLERANCE);
    });
});
