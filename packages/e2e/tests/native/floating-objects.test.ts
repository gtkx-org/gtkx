import * as GObject from "@gtkx/gi/gobject";
import { getHandle, registerWrapperClass, t } from "@gtkx/runtime";
import { getVfuncRegistry } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { didSettle, drainGC } from "./helpers/memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-floating-objects-"));
const library = join(directory, "libgtkx-floating-objects.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);
execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/floating-objects.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

class FloatingObject extends GObject.InitiallyUnowned {}

registerWrapperClass(
    FloatingObject,
    t.bind(library, "gtkx_floating_object_get_type", [], t.biguint64)() as bigint,
    getVfuncRegistry(GObject.InitiallyUnowned),
);

const newFloating = {
    borrowed: t.fn(library, "gtkx_floating_object_new", { args: [], returns: t.object("borrowed") }),
    full: t.fn(library, "gtkx_floating_object_new", { args: [], returns: t.object("full") }),
};
const getId = t.bind(library, "gtkx_floating_object_id", [t.object()], t.uint32);
const wasFinalized = t.bind(library, "gtkx_floating_object_was_finalized", [t.uint32], t.boolean);
const addToParent = t.bind(library, "gtkx_floating_parent_add", [t.object()], t.void);
const removeFromParent = t.bind(library, "gtkx_floating_parent_remove", [], t.void);

const isReleased = (references: { object: WeakRef<FloatingObject>; id: number }): Promise<boolean> =>
    didSettle(() => references.object.deref() === undefined && wasFinalized(references.id) === true);

test.each(["borrowed", "full"] as const)(
    "a floating object returned with %s ownership is finalized once JavaScript drops it",
    async (ownership) => {
        const references = (() => {
            const object = newFloating[ownership]() as FloatingObject;
            expect(object.isFloating()).toBe(false);
            return { object: new WeakRef(object), id: getId(getHandle(object)) as number };
        })();

        expect(await isReleased(references)).toBe(true);
    },
);

test("a returned floating object that a parent sinks lives until the parent releases it", async () => {
    const references = (() => {
        const object = newFloating.borrowed() as FloatingObject;
        addToParent(getHandle(object));
        return { object: new WeakRef(object), id: getId(getHandle(object)) as number };
    })();

    try {
        await drainGC();
        expect(wasFinalized(references.id)).toBe(false);
    } finally {
        removeFromParent();
    }

    expect(await isReleased(references)).toBe(true);
});

test("a returned floating object removed from its parent is finalized once JavaScript drops it", async () => {
    const references = (() => {
        const object = newFloating.borrowed() as FloatingObject;
        addToParent(getHandle(object));
        removeFromParent();
        return { object: new WeakRef(object), id: getId(getHandle(object)) as number };
    })();

    expect(wasFinalized(references.id)).toBe(false);
    expect(await isReleased(references)).toBe(true);
});
