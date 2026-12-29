import * as Gdk from "@gtkx/gi/gdk";
import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as GLib from "@gtkx/gi/glib";
import { expect, test } from "vitest";

const WIDTH = 2048;
const HEIGHT = 2048;
const STRIDE = WIDTH * 4;
const pixels = GLib.Bytes.new(new Uint8Array(STRIDE * HEIGHT));

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

async function collect(): Promise<void> {
    if (globalThis.gc === undefined) {
        throw new Error("External memory tests require --expose-gc");
    }

    await settle();
    globalThis.gc();
    await settle();
}

test.each([
    ["GLib.Bytes", (): object => GLib.Bytes.newFromBytes(pixels, 0, STRIDE * HEIGHT)],
    [
        "GdkPixbuf.Pixbuf",
        (): object => GdkPixbuf.Pixbuf.newFromBytes(pixels, GdkPixbuf.Colorspace.RGB, true, 8, WIDTH, HEIGHT, STRIDE),
    ],
    [
        "Gdk.MemoryTexture",
        (): object => Gdk.MemoryTexture.new(WIDTH, HEIGHT, Gdk.MemoryFormat.R8G8B8A8, pixels, STRIDE),
    ],
])("dropping a %s that holds pixels prompts the garbage collector to free it", async (_, create) => {
    await collect();
    let finalized = 0;

    const registry = new FinalizationRegistry(() => {
        finalized += 1;
    });

    for (let piece = 0; piece < 24 && finalized === 0; piece++) {
        registry.register(create(), piece);
        await pause();
    }

    expect(finalized).toBeGreaterThan(0);
});
