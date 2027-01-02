import type * as GObject from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";
import { getHandle, t } from "@gtkx/runtime/internal";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";
import { drainGC, expectReleased } from "./helpers/memory.js";

type TocEntry = {
    getUid: () => string;
    getToc: () => Toc | null;
    getParent: () => TocEntry | null;
    getSubEntries: () => TocEntry[];
    appendSubEntry: (entry: TocEntry) => void;
};

type Toc = {
    findEntry: (uid: string) => TocEntry | null;
    getEntries: () => TocEntry[];
    appendEntry: (entry: TocEntry) => void;
};

type Buffer = {
    getSize: () => number;
    copyInto: (source: Buffer, flags: number, offset: number, size: number) => boolean;
    copyRegion: (flags: number, offset: number, size: number) => Buffer | null;
};

const directory = mkdtempSync(join(tmpdir(), "gtkx-gstreamer-ownership-"));
const linkDir = join(directory, "link");

const acquire = (pool: CountingPool): Buffer => {
    const [flow, buffer] = pool.acquireBuffer(null);
    expect(flow).toBe(Gst.FlowReturn.OK);

    if (buffer === null) {
        throw new Error("The pool returned no buffer");
    }

    return buffer;
};

declare class BufferPool extends GObject.Object {
    getConfig(): object;
    setConfig(config: object): boolean;
    setActive(active: boolean): boolean;
    acquireBuffer(params: null): [number, Buffer | null];
    releaseBuffer(buffer: Buffer): void;
    protected vfuncFreeBuffer(buffer: Buffer): void;
    protected vfuncReleaseBuffer(buffer: Buffer): void;
}

declare class Device extends GObject.Object {
    constructor(props: { displayName: string; deviceClass: string });
    protected vfuncCreateElement(name: string | null): object | null;
}

await runCodegen({
    libraries: ["Gst-1.0"],
    girPath: resolveGirPath(undefined, directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const Gst = (await import(join(linkDir, "gst", "index.js"))) as {
    init: (argv?: string[]) => string[];
    Bin: new (props: { name: string | null }) => object;
    Buffer: { new: () => Buffer; newMemdup: (data: Uint8Array) => Buffer };
    BufferCopyFlags: { MEMORY: number };
    BufferPool: typeof BufferPool & {
        configSetParams: (config: object, caps: null, size: number, minimum: number, maximum: number) => void;
    };
    Device: typeof Device;
    FlowReturn: { OK: number };
    Toc: { new: (scope: number) => Toc };
    TocEntry: { new: (type: number, uid: string) => TocEntry };
    TocEntryType: { CHAPTER: number; EDITION: number };
    TocScope: { GLOBAL: number };
};

Gst.init(["gtkx", "--gst-disable-registry-update"]);

class CountingPool extends Gst.BufferPool {
    freed = 0;

    protected override vfuncFreeBuffer(buffer: Buffer): void {
        this.freed++;
        super.vfuncFreeBuffer(buffer);
    }
}

class RelayingPool extends CountingPool {
    protected override vfuncReleaseBuffer(buffer: Buffer): void {
        super.vfuncReleaseBuffer(buffer);
    }
}

registerClass(CountingPool, { typeName: "GtkxCountingPool" });
registerClass(RelayingPool, { typeName: "GtkxRelayingPool" });

test("an entry joins a table of contents, and its wrapper ends with the reference it gave up", () => {
    const toc = Gst.Toc.new(Gst.TocScope.GLOBAL);
    const edition = Gst.TocEntry.new(Gst.TocEntryType.EDITION, "edition");
    const chapter = Gst.TocEntry.new(Gst.TocEntryType.CHAPTER, "chapter");
    edition.appendSubEntry(chapter);
    toc.appendEntry(edition);
    const entries = toc.getEntries();
    expect(entries.map((entry) => entry.getUid())).toEqual(["edition"]);
    expect(entries.flatMap((entry) => entry.getSubEntries()).map((entry) => entry.getUid())).toEqual(["chapter"]);
    expect(() => chapter.getUid()).toThrow();
    expect(() => toc.appendEntry(edition)).toThrow();
});

test.each<{ name: string; read: (toc: Toc, edition: TocEntry) => TocEntry | null | undefined }>([
    {
        name: "found in its table",
        read: (toc, edition) => {
            toc.appendEntry(edition);

            return toc.findEntry("chapter");
        },
    },
    {
        name: "read from its parent",
        read: (toc, edition) => {
            toc.appendEntry(edition);

            return toc.getEntries()[0]?.getSubEntries()[0];
        },
    },
    {
        name: "read before its parent joined the table",
        read: (toc, edition) => {
            const [chapter] = edition.getSubEntries();
            toc.appendEntry(edition);

            return chapter;
        },
    },
])("an entry $name keeps its parent and its table of contents", async ({ read }) => {
    const readChapter = () => {
        const edition = Gst.TocEntry.new(Gst.TocEntryType.EDITION, "edition");
        edition.appendSubEntry(Gst.TocEntry.new(Gst.TocEntryType.CHAPTER, "chapter"));

        return read(Gst.Toc.new(Gst.TocScope.GLOBAL), edition);
    };

    const chapters = Array.from({ length: 20 }, readChapter);
    await drainGC();
    const parents = chapters.map((chapter) => chapter?.getParent());
    chapters.length = 0;
    await drainGC();
    const tables = parents.map((parent) => parent?.getToc());
    expect(parents.map((parent) => parent?.getUid())).toEqual(parents.map(() => "edition"));
    expect(tables.map((toc) => toc?.findEntry("chapter")?.getUid())).toEqual(tables.map(() => "chapter"));
});

test("an entry keeps its parent after the parent joins another entry", async () => {
    const readChapter = () => {
        const part = Gst.TocEntry.new(Gst.TocEntryType.CHAPTER, "part");
        const edition = Gst.TocEntry.new(Gst.TocEntryType.EDITION, "edition");
        part.appendSubEntry(Gst.TocEntry.new(Gst.TocEntryType.CHAPTER, "chapter"));
        const [chapter] = part.getSubEntries();
        edition.appendSubEntry(part);

        return chapter;
    };

    const chapters = Array.from({ length: 20 }, readChapter);
    await drainGC();
    const parents = chapters.map((chapter) => chapter?.getParent());
    expect(parents.map((parent) => parent?.getUid())).toEqual(parents.map(() => "part"));
    expect(parents.map((parent) => parent?.getParent()?.getUid())).toEqual(parents.map(() => "edition"));
});

test("a table of contents and its entries are released together", async () => {
    await expectReleased(() => {
        const toc = Gst.Toc.new(Gst.TocScope.GLOBAL);
        const edition = Gst.TocEntry.new(Gst.TocEntryType.EDITION, "edition");
        edition.appendSubEntry(Gst.TocEntry.new(Gst.TocEntryType.CHAPTER, "chapter"));
        toc.appendEntry(edition);
        const entries = toc.getEntries();

        return [toc, edition, ...entries, ...entries.flatMap((entry) => entry.getSubEntries())];
    });
});

test("an entry the same call already uses cannot be transferred, and stays usable", () => {
    const edition = Gst.TocEntry.new(Gst.TocEntryType.EDITION, "edition");
    expect(() => edition.appendSubEntry(edition)).toThrow();
    expect(edition.getUid()).toBe("edition");
});

test("a size of -1 copies all the data after the offset", () => {
    const source = Gst.Buffer.newMemdup(new Uint8Array(16));
    const { MEMORY } = Gst.BufferCopyFlags;
    expect(source.copyRegion(MEMORY, 6, -1)?.getSize()).toBe(10);
    expect(source.copyRegion(MEMORY, 6, 4)?.getSize()).toBe(4);
    expect(() => source.copyRegion(MEMORY, 6, -2)).toThrow(RangeError);
    const target = Gst.Buffer.new();
    expect(target.copyInto(source, MEMORY, 6, -1)).toBe(true);
    expect(target.getSize()).toBe(10);
});

test.each([
    { name: "a pool", Pool: CountingPool },
    { name: "a pool whose override chains up", Pool: RelayingPool },
])("$name keeps a released buffer for its next use", ({ Pool }) => {
    const pool = new Pool();
    const config = pool.getConfig();
    Gst.BufferPool.configSetParams(config, null, 16, 0, 1);
    expect(pool.setConfig(config)).toBe(true);
    expect(pool.setActive(true)).toBe(true);
    const first = acquire(pool);
    pool.releaseBuffer(first);
    expect(() => first.getSize()).toThrow();
    const second = acquire(pool);
    expect(second.getSize()).toBe(16);
    expect(pool.freed).toBe(0);
    pool.releaseBuffer(second);
    pool.setActive(false);
    expect(pool.freed).toBe(1);
});

test("an element a device override creates reaches GStreamer floating and goes with its last reference", async () => {
    const gobject = "libgobject-2.0.so.0";

    const createElement = t.bind(
        "libgstreamer-1.0.so.0",
        "gst_device_create_element",
        [t.object(), t.string()],
        t.buffer,
    );

    const isFloating = t.bind(gobject, "g_object_is_floating", [t.buffer], t.boolean);
    const sink = t.bind(gobject, "g_object_ref_sink", [t.buffer], t.buffer);
    const unref = t.bind(gobject, "g_object_unref", [t.buffer], t.void);
    const created: WeakRef<object>[] = [];

    class Camera extends Gst.Device {
        protected override vfuncCreateElement(name: string | null): object {
            const element = new Gst.Bin({ name });
            created.push(new WeakRef(element));

            return element;
        }
    }

    registerClass(Camera, { typeName: "GtkxCamera" });
    const camera = new Camera({ displayName: "Camera", deviceClass: "Video/Source" });
    const element = createElement(getHandle(camera), "camera");
    expect(isFloating(element)).toBe(true);
    sink(element);
    expect(isFloating(element)).toBe(false);
    unref(element);
    await expectReleased(() => created.flatMap((reference) => reference.deref() ?? []));
});
