import * as GObject from "@gtkx/gi/gobject";
import { t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-value-transforms-"));
const library = join(directory, "libgtkx-value-transforms.so");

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
    join(import.meta.dirname, "fixtures/value-transforms.c"),
    "-o",
    library,
    ...compileFlags,
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const fractionType = t.bind(library, "gtkx_fraction_get_type", [], t.biguint64)() as bigint;
const opaqueType = t.bind(library, "gtkx_opaque_get_type", [], t.biguint64)() as bigint;

const frameRate = t.fn(library, "gtkx_frame_rate", {
    args: [],
    returns: {
        ...t.boxed("GValue", {
            ownership: "borrowed",
            sharedLibrary: "libgobject-2.0.so.0",
            getTypeFnName: "g_value_get_type",
            size: 24,
        }),
        isUnpacked: true,
    },
});

test("a value of a type with no JavaScript form reads as the string its transform produces", () => {
    expect(frameRate()).toBe("30000/1001");
    expect(new GObject.Value().init(fractionType)).toBe("0/1");
});

test("a value of a type with no JavaScript form and no string transform cannot be read", () => {
    expect(() => new GObject.Value().init(opaqueType)).toThrow();
});
