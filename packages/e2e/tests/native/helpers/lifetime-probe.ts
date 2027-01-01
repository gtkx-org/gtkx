import * as GObject from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";
import {
    clearBeforeDispose,
    getHandle,
    installSignalDispatch,
    keepInstances,
    registerWrapperClass,
    resolveFunction,
    t,
} from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import { didSettle } from "./memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-wrapper-lifetime-"));
const library = join(directory, "libgtkx-wrapper-lifetime.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const getId = (object: GObject.Object): number => probeId(getHandle(object)) as number;
const callProbe = (object: GObject.Object): number => probeCall(getHandle(object)) as number;

const emitDisposing = (object: GObject.Object): void => {
    probeEmit(getHandle(object));
};

const setEmitsOnThread = (object: GObject.Object): void => {
    probeSetEmitsOnThread(getHandle(object));
};

const measure = (object: GObject.Object): number => probeMeasure(getHandle(object)) as number;

const bump = (object: GObject.Object): void => {
    probeBump(getHandle(object));
};

const getCount = (object: GObject.Object): number => probeCount(getHandle(object)) as number;
const disposals = (id: number): number => probeDisposals(id) as number;
const defaults = (id: number): number => probeDefaults(id) as number;
const disposedMeasure = (id: number): number => probeDisposedMeasure(id) as number;
const disposedProbe = (id: number): number => probeDisposedProbe(id) as number;
const countEmptied = (id: number): number => probeEmptied(id) as number;
const isFinalized = (id: number): Promise<boolean> => didSettle(() => probeWasFinalized(id) === true);
const contentsSize = (object: GObject.Object): number => probeContentsSize(getHandle(object)) as number;
const disposedContentsSize = (id: number): number => probeDisposedContentsSize(id) as number;

const emitHeldDisposing = (index: number): void => {
    emitHeld(index);
};

const createAndDropNatively = (type: bigint): number => createAndDrop(type) as number;

const holdNatively = (object: GObject.Object): void => {
    hold(getHandle(object));
};

const keepProbes = (): void => {
    keepInstances(KEPT_PROBE, resolveFunction(library, "gtkx_kept_probe_set_source"));
};

const clearProbes = (): void => {
    clearBeforeDispose(CLEARED_PROBE, resolveFunction(library, "gtkx_cleared_probe_clear"));
};

class LifetimeProbe extends GObject.Object {
    declare count: number;

    vfuncProbe(): number {
        return 0;
    }
}

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "../fixtures/wrapper-lifetime.c"),
    "-o",
    library,
    ...compileFlags,
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

registerWrapperClass(LifetimeProbe, t.bind(library, "gtkx_lifetime_probe_get_type", [], t.biguint64)() as bigint, {
    vfuncProbe: {
        className: "LifetimeProbeClass",
        vfuncName: "probe",
        byteOffset: Number(t.bind(library, "gtkx_lifetime_probe_probe_offset", [], t.uint64)()),
        argDescriptors: [t.object("borrowed")],
        returnDescriptor: t.int32,
    },
    vfuncCompanion: {
        className: "LifetimeProbeClass",
        vfuncName: "companion",
        byteOffset: Number(t.bind(library, "gtkx_lifetime_probe_companion_offset", [], t.uint64)()),
        argDescriptors: [t.object("borrowed")],
        returnDescriptor: t.object("full"),
        isReturnRequired: true,
    },
    vfuncContents: {
        className: "LifetimeProbeClass",
        vfuncName: "contents",
        byteOffset: Number(t.bind(library, "gtkx_lifetime_probe_contents_offset", [], t.uint64)()),
        argDescriptors: [t.object("borrowed"), t.uint32],
        returnDescriptor: t.boxed("GBytes", {
            ownership: "full",
            sharedLibrary: "libgobject-2.0.so.0",
            getTypeFnName: "g_bytes_get_type",
            isRefCounted: true,
        }),
        isReturnRequired: true,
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

installSignalDispatch(LifetimeProbe, ["ending"], {
    callback: () =>
        t.callback([{ ...t.object("borrowed"), isCallScoped: true }, t.void], t.void, {
            hasDestroy: true,
            destroyKind: "closureNotify",
            hasUserData: true,
            userDataIndex: 1,
        }),
    emit: () => undefined,
});

class ProbeImpl extends LifetimeProbe {
    value = 7;

    override vfuncProbe(): number {
        return this.value;
    }
}

registerClass(ProbeImpl, { typeName: `GtkxLifetimeProbeImpl${String(process.pid)}` });

const newProbe = t.fn(library, "gtkx_lifetime_probe_new", {
    args: [],
    returns: t.object("full"),
}) as () => LifetimeProbe;

const KEPT_PROBE = t.bind(library, "gtkx_kept_probe_get_type", [], t.biguint64)() as bigint;

const newKeptProbe = t.fn(library, "gtkx_kept_probe_new", {
    args: [],
    returns: t.object("full"),
}) as () => LifetimeProbe;

const CLEARED_PROBE = t.bind(library, "gtkx_cleared_probe_get_type", [], t.biguint64)() as bigint;

const newClearedProbe = t.fn(library, "gtkx_cleared_probe_new", {
    args: [],
    returns: t.object("full"),
}) as () => LifetimeProbe;

const createAndDrop = t.bind(library, "gtkx_lifetime_probe_create_and_drop", [t.gtype], t.uint32);
const probeId = t.bind(library, "gtkx_lifetime_probe_id", [t.object()], t.uint32);
const probeCall = t.bind(library, "gtkx_lifetime_probe_call", [t.object()], t.int32);

const getCompanion = t.fn(library, "gtkx_lifetime_probe_companion", {
    args: [{ type: t.object() }],
    returns: t.object("full"),
}) as (object: GObject.Object) => GObject.Object | null;

const disposedCompanion = t.fn(library, "gtkx_lifetime_probe_disposed_companion", {
    args: [{ type: t.uint32 }],
    returns: t.object("full"),
}) as (id: number) => GObject.Object | null;

const probeContentsSize = t.bind(library, "gtkx_lifetime_probe_contents_size", [t.object()], t.int32);
const probeDisposedContentsSize = t.bind(library, "gtkx_lifetime_probe_disposed_contents_size", [t.uint32], t.int32);
const probeEmit = t.bind(library, "gtkx_lifetime_probe_emit", [t.object()], t.void);
const probeSetEmitsOnThread = t.bind(library, "gtkx_lifetime_probe_set_emits_on_thread", [t.object()], t.void);
const probeMeasure = t.bind(library, "gtkx_lifetime_probe_measure", [t.object()], t.int32);
const probeBump = t.bind(library, "gtkx_lifetime_probe_bump", [t.object()], t.void);
const probeCount = t.bind(library, "gtkx_lifetime_probe_count", [t.object()], t.int32);
const probeDisposals = t.bind(library, "gtkx_lifetime_probe_disposals", [t.uint32], t.uint32);
const probeDefaults = t.bind(library, "gtkx_lifetime_probe_defaults", [t.uint32], t.uint32);
const probeDisposedMeasure = t.bind(library, "gtkx_lifetime_probe_disposed_measure", [t.uint32], t.int32);
const probeDisposedProbe = t.bind(library, "gtkx_lifetime_probe_disposed_probe", [t.uint32], t.int32);
const probeWasFinalized = t.bind(library, "gtkx_lifetime_probe_was_finalized", [t.uint32], t.boolean);
const probeEmptied = t.bind(library, "gtkx_kept_probe_count_emptied", [t.uint32], t.uint32);
const hold = t.bind(library, "gtkx_lifetime_hold", [t.object()], t.void);
const emitHeld = t.bind(library, "gtkx_lifetime_held_emit", [t.uint32], t.void);

const heldAt = t.fn(library, "gtkx_lifetime_held", { args: [{ type: t.uint32 }], returns: t.object("borrowed") }) as (
    index: number,
) => GObject.Object;

const release = t.bind(library, "gtkx_lifetime_release", [], t.void);

export {
    bump,
    callProbe,
    CLEARED_PROBE,
    clearProbes,
    countEmptied,
    contentsSize,
    createAndDropNatively,
    getCount,
    defaults,
    disposals,
    disposedCompanion,
    disposedContentsSize,
    disposedMeasure,
    disposedProbe,
    emitDisposing,
    emitHeldDisposing,
    getCompanion,
    getId,
    heldAt,
    holdNatively,
    isFinalized,
    KEPT_PROBE,
    keepProbes,
    LifetimeProbe,
    measure,
    newClearedProbe,
    newKeptProbe,
    newProbe,
    ProbeImpl,
    release,
    setEmitsOnThread,
};
