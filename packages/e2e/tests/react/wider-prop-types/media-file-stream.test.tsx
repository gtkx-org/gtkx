import type * as Gtk from "@gtkx/gi/gtk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { GBufferedInputStream } from "@gtkx/jsx/gio";
import { GtkMediaFile, GtkVideo } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3WiderPropTypes: true;
    }
}

describe("the inputStream of a GtkMediaFile under future.v3WiderPropTypes", () => {
    it("takes an element, whose stream the media file keeps when it renders again", async () => {
        const media = createRef<Gtk.MediaFile>();
        const stream = createRef<Gio.BufferedInputStream>();
        const source = Gio.MemoryInputStream.newFromBytes(new GLib.Bytes([0]));

        const player = (isLooping: boolean) => (
            <GtkVideo
                loop={isLooping}
                mediaStream={
                    <GtkMediaFile ref={media} inputStream={<GBufferedInputStream ref={stream} baseStream={source} />} />
                }
            />
        );

        const { rerender } = await render(player(false));
        const created = media.current;
        expect(created?.getInputStream()).toBe(stream.current);
        expect(stream.current?.getBaseStream()).toBe(source);
        await rerender(player(true));
        expect(media.current).toBe(created);
        expect(created?.getInputStream()).toBe(stream.current);
    });
});
