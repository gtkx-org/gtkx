import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";
import { promisify } from "@gtkx/runtime";
import { getHandle, t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-shared-buffers-"));
const library = join(directory, "libgtkx-shared-buffers.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gio-2.0"], {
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
    join(import.meta.dirname, "fixtures/shared-buffers.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const fill = t.bind(library, "gtkx_shared_fill", [t.buffer, t.uint64, t.uint8], t.void);
const startSum = t.fn(library, "gtkx_shared_sum_async", {
    args: [
        { type: t.sizedArray(t.uint8, 1, "borrowed", { isBytes: true }), isRequired: true },
        { type: t.uint64 },
        { type: t.object("borrowed", undefined, "GCancellable") },
        {
            type: t.callback([t.object(), t.object(), t.buffer], t.void, {
                hasUserData: true,
                userDataArgIndex: 4,
                userDataIndex: 2,
                scope: "async",
            }),
        },
    ],
    returns: t.void,
});
const finishSum = t.bind(library, "gtkx_shared_sum_finish", [t.object()], t.uint32);
const openGate = t.bind(library, "gtkx_shared_open_gate", [], t.void);

const sumAsync = (bytes: Uint8Array): Promise<number> =>
    promisify(startSum, (result: object) => finishSum(getHandle(result)) as number, null, bytes, bytes.length);

const sharedBytes = (bytes: number[]): Uint8Array<SharedArrayBuffer> => {
    const view = new Uint8Array(new SharedArrayBuffer(bytes.length));
    view.set(bytes);
    return view;
};

test("synchronous calls read and write the memory of SharedArrayBuffer views", () => {
    const view = sharedBytes([97, 98, 99, 100]);
    GIMarshallingTests.arrayUint8In(view);
    fill(view, 2, 7);
    fill(new DataView(view.buffer, 2), 2, 9);
    expect([...view]).toEqual([7, 7, 9, 9]);
});

test.each([
    ["an ArrayBuffer", (bytes: number[]) => Uint8Array.from(bytes)],
    ["a SharedArrayBuffer", sharedBytes],
])("asynchronous calls read a copy of a view of %s taken before they return", async (_, create) => {
    const view = create([1, 2, 3, 4]);
    const sum = sumAsync(view);
    view.fill(100);
    openGate();
    await expect(sum).resolves.toBe(10);
});
