import * as Gdk from "@gtkx/gi/gdk";
import { isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const destroySurface = (display: Gdk.Display): NativeHandle => {
    const surface = Gdk.Surface.newToplevel(display);
    const witness = finalizationWitness(surface);
    surface.destroy();

    expect(surface.isDestroyed()).toBe(true);

    return witness;
};

it("keeps a destroyed surface readable for as long as the application holds it", async () => {
    const display = Gdk.Display.getDefault();

    if (display === null) {
        throw new Error("Surface tests require a display");
    }

    const witness = destroySurface(display);
    await gcUntil(() => !isNativeHandleAlive(witness));

    expect(isNativeHandleAlive(witness)).toBe(false);
});
