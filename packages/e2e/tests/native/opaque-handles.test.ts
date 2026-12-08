import { t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-opaque-handles-"));
const library = join(directory, "libgtkx-opaque-handles.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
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
    join(import.meta.dirname, "fixtures/opaque-handles.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const create = t.bind(library, "gtkx_token_new", [], t.transferredBuffer);
const lend = t.bind(library, "gtkx_token_lend", [], t.buffer);
const ref = t.bind(library, "gtkx_token_ref", [t.buffer], t.transferredBuffer);
const unref = t.bind(library, "gtkx_token_unref", [t.transferredBuffer], t.void);
const refs = t.bind(library, "gtkx_token_refs", [t.buffer], t.int32);
const freed = t.bind(library, "gtkx_token_freed", [], t.uint32);

test("refuses to hand over a handle C only lent, before C runs", () => {
    const before = freed() as number;
    const token = lend();

    expect(() => unref(token)).toThrow();
    expect([refs(token), freed()]).toEqual([1, before]);
});

test("hands over a handle C handed over in full once", () => {
    const before = freed() as number;
    const token = create();

    expect(refs(token)).toBe(1);
    unref(token);
    expect(() => unref(token)).toThrow();
    expect(freed()).toBe(before + 1);
});

test("hands over the reference that ref returns for a lent handle", () => {
    const token = lend();
    const reference = ref(token);

    expect(refs(token)).toBe(2);
    unref(reference);
    expect(() => unref(reference)).toThrow();
    expect(refs(token)).toBe(1);
});
