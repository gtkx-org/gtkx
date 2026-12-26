import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { registerClass } from "@gtkx/runtime";
import { render } from "@gtkx/testing";
import { assert, describe, expect, it } from "vitest";

const COPIED = "application/x-gtkx-test-copied-files";
const MISTYPED = "application/x-gtkx-test-mistyped-files";

const CopiedFiles = registerClass(
    class extends GObject.Object {
        uris: string[] = [];
    },
    { typeName: "E2ECopiedFiles" },
);

const readText = async (deserializer: Gdk.ContentDeserializer): Promise<string> => {
    const bytes = await deserializer
        .getInputStream()
        .readBytesAsync(65_536, deserializer.getPriority(), deserializer.getCancellable());

    return new TextDecoder().decode(bytes.getData());
};

Gdk.contentRegisterDeserializer(COPIED, CopiedFiles, (deserializer) => {
    void readText(deserializer).then((text) => {
        const files = new CopiedFiles();
        files.uris = text.split("\n").slice(1);
        deserializer.setValue(files);
        deserializer.returnSuccess();
    });
});

Gdk.contentRegisterDeserializer(MISTYPED, CopiedFiles, (deserializer) => {
    try {
        deserializer.setValue("copy");
        deserializer.returnSuccess();
    } catch {
        deserializer.returnError(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.INVALID_DATA, "not copied files"));
    }
});

const offer = async (mimeType: string, text: string): Promise<Gdk.Clipboard> => {
    await render(<GtkLabel label="host" />);
    const clipboard = Gdk.Display.getDefault()?.getClipboard();
    assert(clipboard !== undefined);
    clipboard.setContent(Gdk.ContentProvider.newForBytes(mimeType, GLib.Bytes.new(new TextEncoder().encode(text))));

    return clipboard;
};

describe("a JavaScript content deserializer", () => {
    it("passes the object it stores to the reader", async () => {
        const clipboard = await offer(COPIED, "copy\nfile:///tmp/a\nfile:///tmp/b");
        const files = await clipboard.readValueAsync(CopiedFiles, GLib.PRIORITY_DEFAULT, null);

        expect(files).toBeInstanceOf(CopiedFiles);
        expect(files.uris).toEqual(["file:///tmp/a", "file:///tmp/b"]);
    });

    it("refuses a value of another type than the one read", async () => {
        const clipboard = await offer(MISTYPED, "copy\nfile:///tmp/a");

        await expect(clipboard.readValueAsync(CopiedFiles, GLib.PRIORITY_DEFAULT, null)).rejects.toThrow();
    });
});
