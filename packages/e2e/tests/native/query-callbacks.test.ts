import { onSignal } from "@gtkx/runtime";
import { getHandle, t } from "@gtkx/runtime/internal";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";

type Caps = { toString: () => string };

type Query = {
    setCapsResult: (caps: Caps | null) => void;
    parseCapsResult: () => Caps | null;
    addAllocationPool: (pool: null, size: number, minBuffers: number, maxBuffers: number) => void;
    getNAllocationPools: () => number;
};

type Event = { getSeqnum: () => number };
type PadProbeInfo = { getQuery: () => Query; getEvent: () => Event };

type Pad = {
    setQueryFunctionFull: (query: (pad: Pad, parent: unknown, query: Query) => boolean) => void;
    query: (query: Query) => boolean;
    setActive: (active: boolean) => boolean;
    addProbe: (mask: number, callback: (pad: Pad, info: PadProbeInfo) => number) => bigint;
    sendEvent: (event: Event) => boolean;
};

const directory = mkdtempSync(join(tmpdir(), "gtkx-query-callbacks-"));
const library = join(directory, "libgtkx-query-signals.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gstreamer-1.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const askPad = (answer: (query: Query) => void): Query => {
    const pad = new Gst.Pad({ name: "src", direction: Gst.PadDirection.SRC });

    pad.setQueryFunctionFull((_pad, _parent, query) => {
        answer(query);

        return true;
    });

    const query = Gst.Query.newCaps(Gst.Caps.newAny());
    expect(pad.query(query)).toBe(true);

    return query;
};

const probeQuery = (answer: (query: Query) => void): Query => {
    const pad = new Gst.Pad({ name: "src", direction: Gst.PadDirection.SRC });
    pad.setQueryFunctionFull(() => false);

    pad.addProbe(Gst.PadProbeType.QUERY_UPSTREAM, (_pad, info) => {
        answer(info.getQuery());

        return Gst.PadProbeReturn.HANDLED;
    });

    const query = Gst.Query.newCaps(Gst.Caps.newAny());
    expect(pad.query(query)).toBe(true);

    return query;
};

const proposeAllocation = (answer: (query: Query) => void): Query => {
    const sink = new GstApp.AppSink({ emitSignals: true });
    const pad = sink.getStaticPad("sink");
    expect(pad?.setActive(true)).toBe(true);

    sink.connect("propose-allocation", (query) => {
        answer(query);

        return true;
    });

    const query = Gst.Query.newAllocation(Gst.Caps.fromString("video/x-raw"), true);
    expect(pad?.query(query)).toBe(true);

    return query;
};

const askEmitter = (answer: (query: Query) => void): string | null => {
    const emitter = newEmitter();

    onSignal(emitter, "ask", (query) => {
        answer(query as Query);

        return true;
    });

    return ask(getHandle(emitter));
};

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/query-signals.c"),
    "-o",
    library,
    ...compileFlags,
]);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["GstApp-1.0"],
    girPath: resolveGirPath(undefined, directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const Gst = (await import(join(linkDir, "gst", "index.js"))) as {
    init: (argv?: string[]) => string[];
    Caps: { fromString: (string: string) => Caps | null; newAny: () => Caps };
    Event: { newReconfigure: () => Event };
    Pad: new (props: { name: string; direction: number }) => Pad;
    PadDirection: { SRC: number };
    PadProbeReturn: { DROP: number; HANDLED: number };
    PadProbeType: { QUERY_UPSTREAM: number; EVENT_UPSTREAM: number };
    Query: { newCaps: (filter: Caps | null) => Query; newAllocation: (caps: Caps | null, needPool: boolean) => Query };
};

const GstApp = (await import(join(linkDir, "gstapp", "index.js"))) as {
    AppSink: new (props: { emitSignals: boolean }) => {
        getStaticPad: (name: string) => Pad | null;
        connect: (signal: "propose-allocation", handler: (query: Query) => boolean) => number;
    };
};

const newEmitter = t.fn(library, "gtkx_query_emitter_new", { args: [], returns: t.object("full") }) as () => object;

const ask = t.bind(library, "gtkx_query_emitter_ask", [t.object()], t.string("full")) as (
    emitter: unknown,
) => string | null;

Gst.init(["gtkx", "--gst-disable-registry-update"]);

test("a pad query function answers the caps query it is lent, and its caller reads the answer", () => {
    const query = askPad((lent) => {
        lent.setCapsResult(Gst.Caps.fromString("audio/x-raw"));
    });

    expect(query.parseCapsResult()?.toString()).toBe("audio/x-raw");
});

test("a propose-allocation handler adds a pool to the allocation query it is lent", () => {
    const query = proposeAllocation((lent) => {
        lent.addAllocationPool(null, 4096, 2, 0);
    });

    expect(query.getNAllocationPools()).toBe(1);
});

test("a handler of a signal its bindings do not declare answers the query the signal lends it", () => {
    expect(
        askEmitter((lent) => {
            lent.setCapsResult(Gst.Caps.fromString("audio/x-raw"));
        }),
    ).toBe("audio/x-raw");
});

test("a pad probe answers the caps query its info lends it, and the caller reads the answer", () => {
    const query = probeQuery((lent) => {
        lent.setCapsResult(Gst.Caps.fromString("audio/x-raw"));
    });

    expect(query.parseCapsResult()?.toString()).toBe("audio/x-raw");
});

test("a query kept past the handler it was lent to cannot be used", () => {
    const uses: (() => unknown)[] = [];

    askPad((lent) => {
        uses.push(() => lent.parseCapsResult());
    });

    proposeAllocation((lent) => {
        uses.push(() => lent.getNAllocationPools());
    });

    askEmitter((lent) => {
        uses.push(() => lent.parseCapsResult());
    });

    probeQuery((lent) => {
        uses.push(() => lent.parseCapsResult());
    });

    expect(uses).toHaveLength(4);

    for (const use of uses) {
        expect(use).toThrow();
    }
});

test("an event a pad probe reads from its info stays usable once the probe returns", () => {
    const pad = new Gst.Pad({ name: "src", direction: Gst.PadDirection.SRC });
    expect(pad.setActive(true)).toBe(true);
    const kept: Event[] = [];

    pad.addProbe(Gst.PadProbeType.EVENT_UPSTREAM, (_pad, info) => {
        kept.push(info.getEvent());

        return Gst.PadProbeReturn.DROP;
    });

    const event = Gst.Event.newReconfigure();
    const seqnum = event.getSeqnum();
    expect(pad.sendEvent(event)).toBe(true);
    expect(kept.map((each) => each.getSeqnum())).toEqual([seqnum]);
});
