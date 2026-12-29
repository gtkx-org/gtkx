import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { createTypeNameFactory } from "../helpers/unique-name.js";

const uniqueName = createTypeNameFactory("_");
const DATA = new Uint8Array(200_000).map((_, index) => index % 251);

const memoryStream = (data: Uint8Array): Gio.MemoryInputStream =>
    Gio.MemoryInputStream.newFromBytes(GLib.Bytes.new(data));

const breakAfterFirst = async (iterable: AsyncIterable<unknown>): Promise<void> => {
    for await (const _item of iterable) {
        break;
    }
};

const returnFirst = async <T,>(iterable: AsyncIterable<T>): Promise<T | undefined> => {
    for await (const item of iterable) {
        return item;
    }

    return undefined;
};

const throwOnFirst = async (iterable: AsyncIterable<unknown>): Promise<void> => {
    for await (const _item of iterable) {
        throw new RangeError("stop");
    }
};

const strings = (items: GObject.Object[]): (string | null)[] =>
    items.map((item) => (item instanceof Gtk.StringObject ? item.getString() : null));

describe("reading a Gio.InputStream with for await", () => {
    it("reads the stream to its end in chunks and closes it", async () => {
        const stream = memoryStream(DATA);
        const chunks: Uint8Array[] = [];

        for await (const chunk of stream) {
            chunks.push(chunk);
        }

        expect(Buffer.concat(chunks)).toEqual(Buffer.from(DATA));
        expect(chunks.length).toBeGreaterThan(1);
        expect(stream.isClosed()).toBe(true);
    });

    it("closes the stream when the loop breaks", async () => {
        const stream = memoryStream(DATA);
        await breakAfterFirst(stream);
        expect(stream.isClosed()).toBe(true);
    });

    it("closes the stream when the loop returns", async () => {
        const stream = memoryStream(DATA);
        expect((await returnFirst(stream))?.length).toBeGreaterThan(0);
        expect(stream.isClosed()).toBe(true);
    });

    it("closes the stream when the loop throws", async () => {
        const stream = memoryStream(DATA);
        await expect(throwOnFirst(stream)).rejects.toThrow(RangeError);
        expect(stream.isClosed()).toBe(true);
    });

    it("closes the stream and rejects when a read fails", async () => {
        const stream = Gio.ConverterInputStream.new(
            memoryStream(new TextEncoder().encode("not gzip data")),
            Gio.ZlibDecompressor.new(Gio.ZlibCompressorFormat.GZIP),
        );

        await expect(breakAfterFirst(stream)).rejects.toThrow();
        expect(stream.isClosed()).toBe(true);
    });

    it("ends the loop and closes the stream when a signal aborts while no data arrives", async () => {
        const child = Gio.Subprocess.new(["sleep", "60"], Gio.SubprocessFlags.STDOUT_PIPE);
        const stream = child.getStdoutPipe();
        const controller = new AbortController();
        const reason = new RangeError("unmounted");

        if (stream === null) {
            throw new Error("The subprocess has no output pipe");
        }

        const loop = breakAfterFirst(stream.values(controller.signal));
        controller.abort(reason);
        await expect(loop).rejects.toBe(reason);
        expect(stream.isClosed()).toBe(true);
        child.forceExit();
    });

    it("closes the stream when a signal aborts between two chunks", async () => {
        const stream = memoryStream(DATA);
        const controller = new AbortController();
        const chunks: Uint8Array[] = [];

        const read = async (): Promise<void> => {
            for await (const chunk of stream.values(controller.signal)) {
                chunks.push(chunk);
                controller.abort();
            }
        };

        await expect(read()).rejects.toThrow(DOMException);
        expect(chunks).toHaveLength(1);
        expect(stream.isClosed()).toBe(true);
    });
});

describe("listing a Gio.FileEnumerator with for await", () => {
    let directory = "";

    const enumerate = (): Promise<Gio.FileEnumerator> =>
        Gio.File.newForPath(directory).enumerateChildrenAsync(
            "standard::name",
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
        );

    const createFiles = (count: number): string[] => {
        directory = mkdtempSync(join(tmpdir(), "gtkx-enumerator-"));
        const names = Array.from({ length: count }, (_, index) => `file-${String(index)}`);

        for (const name of names) {
            writeFileSync(join(directory, name), name);
        }

        return names;
    };

    afterEach(() => {
        rmSync(directory, { recursive: true, force: true });
    });

    it("yields every file and closes the enumerator", async () => {
        const names = createFiles(70);
        const enumerator = await enumerate();
        const listed: string[] = [];

        for await (const info of enumerator) {
            listed.push(info.getName());
        }

        expect(listed.toSorted()).toEqual(names.toSorted());
        expect(enumerator.isClosed()).toBe(true);
    });

    it("closes the enumerator when the loop breaks", async () => {
        createFiles(3);
        const enumerator = await enumerate();
        await breakAfterFirst(enumerator);
        expect(enumerator.isClosed()).toBe(true);
    });

    it("closes the enumerator when the loop throws", async () => {
        createFiles(3);
        const enumerator = await enumerate();
        await expect(throwOnFirst(enumerator)).rejects.toThrow(RangeError);
        expect(enumerator.isClosed()).toBe(true);
    });

    it("ends the loop and closes the enumerator when a signal aborts or a cancellable is cancelled", async () => {
        createFiles(3);
        const aborted = await enumerate();
        const cancelled = await enumerate();
        const cancellable = Gio.Cancellable.new();
        cancellable.cancel();
        await expect(breakAfterFirst(aborted.values(AbortSignal.abort()))).rejects.toThrow(DOMException);

        await expect(breakAfterFirst(cancelled.values(cancellable))).rejects.toMatchObject({
            code: Gio.IOErrorEnum.CANCELLED,
        });

        expect([aborted.isClosed(), cancelled.isClosed()]).toEqual([true, true]);
    });
});

describe("iterating a Gio.ListModel", () => {
    it("lists a display's monitors", () => {
        const display = new Gtk.Label({}).getDisplay();
        const monitors = [...display.getMonitors()];
        expect(monitors).toHaveLength(display.getMonitors().getNItems());
        expect(monitors[0]).toBeInstanceOf(Gdk.Monitor);
    });

    it("lists the items of a generated model in order", () => {
        const names = Gtk.StringList.new(["Ada", "Grace", "Linus"]);
        const listed: GObject.Object[] = [];

        for (const name of names) {
            listed.push(name);
        }

        expect(strings(listed)).toEqual(["Ada", "Grace", "Linus"]);
    });

    it("lists the items of a model whose class GTKX composes at run time", () => {
        const first = new Gtk.Label({});
        const second = new Gtk.Label({});
        const box = new Gtk.Box({});
        box.append(first);
        box.append(second);
        expect([...box.observeChildren()]).toEqual([first, second]);
    });

    it.each([
        {
            owner: "Adw.TabView",
            createOwner: () => {
                const view = new Adw.TabView();
                view.append(new Gtk.Label({}));
                view.append(new Gtk.Label({}));

                return view;
            },
        },
        {
            owner: "Gtk.Notebook",
            createOwner: () => {
                const notebook = new Gtk.Notebook();
                notebook.appendPage(new Gtk.Label({}), null);
                notebook.appendPage(new Gtk.Label({}), null);

                return notebook;
            },
        },
        {
            owner: "Gtk.Assistant",
            createOwner: () => {
                const assistant = new Gtk.Assistant();
                assistant.appendPage(new Gtk.Label({}));
                assistant.appendPage(new Gtk.Label({}));

                return assistant;
            },
        },
    ])("lists the pages of a $owner and logs no critical", async ({ createOwner }) => {
        const pages = createOwner().getPages();
        const listed: GObject.Object[] = [];

        const criticals = await collectCriticals(() => {
            listed.push(...pages);
        });

        expect(listed).toEqual([pages.getItem(0), pages.getItem(1)]);
        expect(criticals).toEqual([]);
    });

    it("lists the items of a registered JavaScript model", () => {
        const Names = registerClass(
            class extends GObject.Object implements Gio.ListModelImpl {
                names = ["Ada", "Grace"].map((name) => Gtk.StringObject.new(name));

                vfuncGetItemType(): bigint {
                    return Gtk.StringObject.prototype.__type__;
                }

                vfuncGetNItems(): number {
                    return this.names.length;
                }

                vfuncGetItem(position: number): GObject.Object | null {
                    return this.names[position] ?? null;
                }
            },
            { typeName: uniqueName("GtkxIterableNames"), implements: [Gio.ListModel] },
        );

        expect(strings([...new Names()])).toEqual(["Ada", "Grace"]);
    });
});
