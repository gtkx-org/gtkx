import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { getHandle, t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

type LabeledObject = GObject.Object & { label?: string };

const directory = mkdtempSync(join(tmpdir(), "gtkx-address-reuse-"));
const library = join(directory, "libgtkx-address-reuse.so");
execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/address-reuse.c"),
    "-o",
    library,
    ...execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], { encoding: "utf8" })
        .trim()
        .split(/\s+/),
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const getItem = t.bind("libgio-2.0.so.0", "g_list_model_get_item", [t.object(), t.uint32], t.object("full"));
const directHash = t.bind("libglib-2.0.so.0", "g_direct_hash", [t.object()], t.uint32);
const newRecycled = t.fn(library, "gtkx_recycled_object_new", { args: [], returns: t.object("full") });
const hasSurvivor = t.bind(library, "gtkx_recycled_object_has_survivor", [], t.boolean);
const replaceSurvivor = t.fn(library, "gtkx_recycled_object_replace_survivor", { args: [], returns: t.object("full") });
const getAddress = (object: object): number => directHash(getHandle(object)) as number;

const asObject = (value: unknown): LabeledObject => {
    if (!(value instanceof GObject.Object)) {
        throw new TypeError("The address reuse fixture returned no object");
    }

    return value;
};

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function collect(): Promise<void> {
    if (globalThis.gc === undefined) {
        throw new Error("Wrapper identity tests require --expose-gc");
    }

    await settle();
    globalThis.gc();
    await settle();
}

test("an object that reaches JavaScript again arrives as the handle its wrapper is bound to", () => {
    const store = Gio.ListStore.new(Gio.SimpleAction);
    const action = Gio.SimpleAction.new("held", null);
    store.append(action);

    expect(getItem(getHandle(store), 0)).toBe(getHandle(action));
    expect(store.getItem(0)).toBe(action);
});

test("an object created where a finalized one lived gets a new wrapper", async () => {
    const address = (() => {
        const first = asObject(newRecycled());
        first.label = "first";

        return getAddress(first);
    })();

    while (hasSurvivor() !== true) {
        await collect();
    }
    const reused = asObject(replaceSurvivor());

    expect(getAddress(reused)).toBe(address);
    expect(reused.label).toBeUndefined();
});
