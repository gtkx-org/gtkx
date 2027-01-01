import * as Gdk from "@gtkx/gi/gdk";
import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { registerClass } from "@gtkx/runtime";
import { render } from "@gtkx/testing";
import { assert, describe, expect, it } from "vitest";

type ContentType = typeof Gdk.Texture | typeof GdkPixbuf.Pixbuf | typeof Gio.File;

const TEXT = "text/plain;charset=utf-8";
const URIS = "text/uri-list";

const createEmpty = (type: ContentType): GObject.Value => {
    const value = new GObject.Value();
    value.init(type);

    return value;
};

const serialize = async (value: GObject.Value, mimeType: string): Promise<string> => {
    const stream = Gio.MemoryOutputStream.newResizable();
    await Gdk.contentSerializeAsync(stream, mimeType, value, GLib.PRIORITY_DEFAULT);
    stream.close(null);

    return new TextDecoder().decode(stream.stealAsBytes().getData());
};

const createPicture = (): Gdk.Texture =>
    Gdk.MemoryTexture.new(1, 1, Gdk.MemoryFormat.R8G8B8A8, GLib.Bytes.new(new Uint8Array(4)), 4);

const getClipboard = async (): Promise<Gdk.Clipboard> => {
    await render(<GtkLabel label="Board" />);
    const clipboard = Gdk.Display.getDefault()?.getClipboard();
    assert(clipboard !== undefined);

    return clipboard;
};

class EmptyProvider extends Gdk.ContentProvider {
    contentType: ContentType = Gdk.Texture;

    protected override vfuncRefFormats(): Gdk.ContentFormats {
        return Gdk.ContentFormats.newForGtype(this.contentType);
    }

    protected override vfuncGetValue(value: GObject.Value): [boolean, GObject.Value] {
        return [true, value];
    }
}

class PictureProvider extends Gdk.ContentProvider {
    picture: Gdk.Texture | null = null;

    protected override vfuncRefFormats(): Gdk.ContentFormats {
        return Gdk.ContentFormats.newForGtype(Gdk.Texture);
    }

    protected override vfuncGetValue(value: GObject.Value): [boolean, GObject.Value] {
        value.setObject(this.picture);

        return [this.picture !== null, value];
    }
}

registerClass(EmptyProvider);
registerClass(PictureProvider);

describe("serializing a value that holds nothing", () => {
    it.each([
        ["Gdk.Texture", Gdk.Texture],
        ["GdkPixbuf.Pixbuf", GdkPixbuf.Pixbuf],
    ])("rejects for a %s", async (_name, type) => {
        await expect(serialize(createEmpty(type), "image/png")).rejects.toMatchObject({
            code: Gio.IOErrorEnum.NOT_FOUND,
        });
    });

    it.each([TEXT, URIS])("writes no file as %s", async (mimeType) => {
        await expect(serialize(createEmpty(Gio.File), mimeType)).resolves.toBe("");
    });

    it.each<[string, (clipboard: Gdk.Clipboard, value: GObject.Value) => void]>([
        ["Clipboard.set()", (clipboard, value) => clipboard.set(value)],
        [
            "ContentProvider.newForValue()",
            (clipboard, value) => clipboard.setContent(Gdk.ContentProvider.newForValue(value)),
        ],
    ])("offers no picture to other apps after %s", async (_name, offer) => {
        const clipboard = await getClipboard();
        offer(clipboard, createEmpty(Gdk.Texture));
        expect(clipboard.getFormats().containMimeType("image/png")).toBe(false);
        offer(clipboard, createEmpty(GdkPixbuf.Pixbuf));
        expect(clipboard.getFormats().containMimeType("image/png")).toBe(false);
    });

    it.each<[string, ContentType, string]>([
        ["Gdk.Texture", Gdk.Texture, "image/png"],
        ["GdkPixbuf.Pixbuf", GdkPixbuf.Pixbuf, "image/png"],
        ["Gio.File", Gio.File, TEXT],
    ])("sends nothing when a content provider has no %s to give", async (_name, contentType, mimeType) => {
        const clipboard = await getClipboard();
        const provider = new EmptyProvider();
        provider.contentType = contentType;
        clipboard.setContent(provider);
        const [stream] = await clipboard.readAsync([mimeType], GLib.PRIORITY_DEFAULT);
        assert(stream !== null);
        const bytes = await stream.readBytesAsync(1, GLib.PRIORITY_DEFAULT);
        expect(bytes.getSize()).toBe(0);
        await expect(clipboard.readValueAsync(contentType, GLib.PRIORITY_DEFAULT)).resolves.toBeNull();
    });
});

it("serializes a file", async () => {
    const value = createEmpty(Gio.File);
    value.setObject(Gio.fileNewForPath("/srv/report.txt"));
    await expect(serialize(value, TEXT)).resolves.toBe("/srv/report.txt");
});

it("offers a picture to other apps", async () => {
    const clipboard = await getClipboard();
    clipboard.set(createPicture());
    await expect(clipboard.readTextureAsync()).resolves.toHaveProperty("width", 1);
});

it("reads the picture that a content provider supplies", async () => {
    const clipboard = await getClipboard();
    const provider = new PictureProvider();
    provider.picture = createPicture();
    clipboard.setContent(provider);
    await expect(clipboard.readTextureAsync()).resolves.toHaveProperty("width", 1);
});

it("finishes every read when a content provider answers false", async () => {
    const clipboard = await getClipboard();
    clipboard.setContent(new PictureProvider());
    await expect(clipboard.readTextureAsync()).rejects.toThrow();
    const [stream] = await clipboard.readAsync(["image/png"], GLib.PRIORITY_DEFAULT);
    assert(stream !== null);
    const bytes = await stream.readBytesAsync(1, GLib.PRIORITY_DEFAULT);
    expect(bytes.getSize()).toBe(0);
});
