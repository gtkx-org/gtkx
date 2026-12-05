import * as GObject from "@gtkx/gi/gobject";
import { getHandle, onSignal, registerClass, registerWrapperClass, t } from "@gtkx/runtime";
import { installSignalDispatch } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { didSettle } from "./helpers/memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-wrapper-lifetime-"));
const library = join(directory, "libgtkx-wrapper-lifetime.so");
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
    join(import.meta.dirname, "fixtures/wrapper-lifetime.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

class LifetimeProbe extends GObject.Object {
    vfuncProbe(): number {
        return 0;
    }
}

registerWrapperClass(LifetimeProbe, t.bind(library, "gtkx_lifetime_probe_get_type", [], t.biguint64)() as bigint, {
    vfuncProbe: {
        className: "LifetimeProbeClass",
        vfuncName: "probe",
        byteOffset: Number(t.bind(library, "gtkx_lifetime_probe_probe_offset", [], t.uint64)()),
        argDescriptors: [t.object("borrowed")],
        returnDescriptor: t.int32,
    },
});
installSignalDispatch(LifetimeProbe, ["disposing"], {
    callback: () =>
        t.callback([t.object("borrowed"), t.void], t.void, {
            hasDestroy: true,
            destroyKind: "closureNotify",
            hasUserData: true,
            userDataIndex: 1,
        }),
    emit: () => undefined,
});

const PARENT_PROBE = -1;
const newProbe = t.fn(library, "gtkx_lifetime_probe_new", { args: [], returns: t.object("full") });
const getId = t.bind(library, "gtkx_lifetime_probe_id", [t.object()], t.uint32);
const callProbe = t.bind(library, "gtkx_lifetime_probe_call", [t.object()], t.int32);
const emitDisposing = t.bind(library, "gtkx_lifetime_probe_emit", [t.object()], t.void);
const disposals = t.bind(library, "gtkx_lifetime_probe_disposals", [t.uint32], t.uint32);
const disposedProbe = t.bind(library, "gtkx_lifetime_probe_disposed_probe", [t.uint32], t.int32);
const wasFinalized = t.bind(library, "gtkx_lifetime_probe_was_finalized", [t.uint32], t.boolean);

const ProbeImpl = registerClass(
    class LifetimeProbeImpl extends LifetimeProbe {
        value = 7;

        override vfuncProbe(): number {
            return this.value;
        }
    },
    { typeName: `GtkxLifetimeProbeImpl${String(process.pid)}` },
);

const isFinalized = (id: number): Promise<boolean> => didSettle(() => wasFinalized(id) === true);

test("a handler connected through a wrapper is disconnected once the wrapper is collected", async () => {
    let calls = 0;
    const id = (() => {
        const probe = newProbe() as LifetimeProbe;
        onSignal(probe, "disposing", () => {
            calls += 1;
        });
        emitDisposing(getHandle(probe));
        return getId(getHandle(probe)) as number;
    })();

    expect(calls).toBe(1);
    expect(await isFinalized(id)).toBe(true);
    expect(calls).toBe(1);
    expect(disposals(id)).toBe(1);
});

test("an override does not run for an instance whose wrapper was collected", async () => {
    const id = (() => {
        const probe = new ProbeImpl();
        expect(callProbe(getHandle(probe))).toBe(7);
        return getId(getHandle(probe)) as number;
    })();

    expect(await isFinalized(id)).toBe(true);
    expect(disposedProbe(id)).toBe(PARENT_PROBE);
    expect(disposals(id)).toBe(1);
});
