import type * as native from "@gtkx/native";
import { alloc, isNativeHandleAlive, resolveType, t } from "@gtkx/runtime/internal";
import { execFile } from "node:child_process";
import { copyFileSync, mkdtempDisposableSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { getThrownStack } from "./helpers/thrown-stack.js";

const run = promisify(execFile);
const fixture = fileURLToPath(new URL("./fixtures/library-handles.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

test("a handle of another native addon is refused", () => {
    const require = createRequire(import.meta.url);
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-addon-"));
    const copy = join(directory.path, "copy.node");
    const packageDirectory = dirname(require.resolve("@gtkx/native/package.json"));
    copyFileSync(join(packageDirectory, `native.linux-${process.arch}-gnu.node`), copy);
    const addon = require(copy) as typeof native;
    expect(isNativeHandleAlive(alloc(16))).toBe(true);
    expect(() => isNativeHandleAlive(addon.alloc(16))).toThrow();
});

test.each(["libgtkx-missing.so,libglib-2.0.so.0", "libc.so.6,libgtkx-missing.so,libglib-2.0.so.0"])(
    "a symbol is found in whichever library of %s has it",
    (sharedLibrary) => {
        const clock = t.bind(sharedLibrary, "g_get_monotonic_time", [], t.bigint64);
        expect(clock()).toBeGreaterThan(0n);
        expect(resolveType(sharedLibrary, "g_get_monotonic_time")).toBeGreaterThan(0n);
    },
);

test("a symbol that no listed library has is refused on each use, and a type without its function is unknown", () => {
    const sharedLibrary = "libc.so.6,libglib-2.0.so.0,libgtkx-missing.so";
    const absent = t.bind(sharedLibrary, "gtkx_missing_symbol", [], t.void);
    expect(() => absent()).toThrow();
    expect(() => absent()).toThrow();
    expect(resolveType(sharedLibrary, "gtkx_missing_get_type")).toBe(0n);
});

test("the error of a call to a missing symbol shows the caller", () => {
    const absent = t.fn("libc.so.6", "gtkx_missing_symbol", { args: [], returns: t.void });
    expect(getThrownStack(() => absent())).toContain(import.meta.filename);
});

test("a loadable library does not inspect malformed later candidates", () => {
    const absolute = t.bind("libc.so.6,libgtkx-missing.so\0", "abs", [t.int32], t.int32);
    expect(absolute(-53)).toBe(53);
});

test.each(["\0suffix", "\0"])("bound symbol suffix %j is rejected on use", (suffix) => {
    const absolute = t.bind("libc.so.6", `abs${suffix}`, [t.int32], t.int32);
    expect(() => absolute(-7)).toThrow();
});

test.each(["libc.so.6\0suffix", "libc.so.6\0", "libgtkx-missing.so\0,libc.so.6"])(
    "malformed library name %j cannot select a fallback",
    (candidate) => {
        const absolute = t.bind(candidate, "abs", [t.int32], t.int32);
        expect(() => absolute(-7)).toThrow(TypeError);
    },
);

test.each(["libgtkx-missing.so", "libc.so.6"])(
    "invalid signatures fail before resolving missing targets from %s",
    (library) => {
        expect(() => t.bind(library, "gtkx_missing_symbol", [], t.array(t.int32, "input"))).toThrow();
        const absent = t.bind(library, "gtkx_missing_symbol", [], t.void);
        expect(() => absent()).toThrow();
    },
);

test("a failed lazy target can load a library that becomes available later", () => {
    const report = process.report.getReport();

    if (!("sharedObjects" in report) || !Array.isArray(report.sharedObjects)) {
        throw new Error("The process report must list loaded libraries");
    }

    const libc = report.sharedObjects.find(
        (path: unknown): path is string => typeof path === "string" && path.endsWith("/libc.so.6"),
    );

    if (libc === undefined) {
        throw new Error("The process must have loaded libc");
    }

    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-library-handles-"));
    const candidate = join(directory.path, "late-library.so");
    const absolute = t.bind(candidate, "abs", [t.int32], t.int32);
    expect(() => absolute(-17)).toThrow();
    symlinkSync(libc, candidate);
    expect(absolute(-17)).toBe(17);
    expect(absolute(-29)).toBe(29);
});

test("compiled and attached bindings remain executable across collection", async () => {
    const gc = globalThis.gc;

    if (gc === undefined) {
        throw new Error("Library handle tests require --expose-gc");
    }

    const pending = t.bind("libc.so.6", "abs", [t.int32], t.int32);
    const attached = t.bind("libm.so.6", "floor", [t.float64], t.float64);
    expect(attached(19.75)).toBe(19);
    await new Promise<void>((resolve) => setImmediate(resolve));
    gc();
    expect(pending(-41)).toBe(41);
    expect(attached(-8.25)).toBe(-9);
});

test("separate runtime environments reuse libraries after orderly worker shutdown", async ({ signal }) => {
    const result = await run(process.execPath, ["--import", loader, fixture], { signal });

    expect(JSON.parse(result.stdout)).toEqual([
        { before: 31, after: 47, typeName: "GBytes", heldBefore: 23, heldAfter: 23 },
        { before: 31, after: 47, typeName: "GBytes", heldBefore: 23, heldAfter: 23 },
    ]);
});
