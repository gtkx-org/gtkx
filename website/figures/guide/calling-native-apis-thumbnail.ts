import * as Gdk from "@gtkx/gi/gdk";
import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as Gio from "@gtkx/gi/gio";
import { useEffect, useState } from "react";

const loadThumbnail = async (
    path: string,
    size: number,
    signal: AbortSignal,
) => {
    const stream = await Gio.File.newForPath(path).readAsync(0, signal);
    const pixbuf = await GdkPixbuf.Pixbuf.newFromStreamAtScaleAsync(
        stream,
        size,
        size,
        true,
        signal,
    ).finally(() => stream.close(null));
    if (pixbuf === null) throw new Error(`Cannot decode ${path}`);

    return Gdk.MemoryTexture.new(
        pixbuf.getWidth(),
        pixbuf.getHeight(),
        pixbuf.getHasAlpha()
            ? Gdk.MemoryFormat.R8G8B8A8
            : Gdk.MemoryFormat.R8G8B8,
        pixbuf.readPixelBytes(),
        pixbuf.getRowstride(),
    );
};

export const useThumbnail = (path: string, size: number) => {
    const [loaded, setLoaded] = useState<{
        path: string;
        texture: Gdk.Texture;
    } | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        loadThumbnail(path, size, controller.signal).then(
            (texture) => setLoaded({ path, texture }),
            (error: unknown) => {
                if (!controller.signal.aborted) console.error(error);
            },
        );

        return () => controller.abort();
    }, [path, size]);

    return loaded?.path === path ? loaded.texture : null;
};
