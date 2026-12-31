import * as Gdk from "@gtkx/gi/gdk";
import { expect, test } from "vitest";

test("a PNG that GTK wrote keeps the color state of its texture", () => {
    const colorState = Gdk.ColorState.getRec2100Pq();
    const format = Gdk.MemoryFormat.R16G16B16;
    const builder = new Gdk.MemoryTextureBuilder({ width: 1, height: 1, stride: 6, format, colorState });
    builder.setBytes(new Uint8Array(6));
    const texture = Gdk.Texture.newFromBytes(builder.build().saveToPngBytes());
    expect(texture.getColorState().equal(colorState)).toBe(true);
});
