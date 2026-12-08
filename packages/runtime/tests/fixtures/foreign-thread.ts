import { keepAlive, quit } from "@gtkx/runtime";
import {
    connectSignal,
    type ExternalObject,
    getHandle,
    type Handle,
    registerWrapperClass,
    resolveType,
    t,
    toClosure,
    wrapHandle,
} from "@gtkx/runtime/internal";

const gst = "libgstreamer-1.0.so.0";
const glib = "libglib-2.0.so.0";
const NANOSECONDS_PER_SECOND = 1_000_000_000n;
const MESSAGE_EOS = 1;
const STATE_NULL = 1;
const STATE_PLAYING = 4;

class Element {}
class Bus {}
class Pad {}
class Buffer {}

const init = t.bind(gst, "gst_init", [t.buffer, t.buffer], t.void);
init(null, null);
registerWrapperClass(Element, resolveType(gst, "gst_element_get_type"));
registerWrapperClass(Bus, resolveType(gst, "gst_bus_get_type"));
registerWrapperClass(Pad, resolveType(gst, "gst_pad_get_type"));
registerWrapperClass(Buffer, resolveType(gst, "gst_buffer_get_type"));

const parseLaunch = t.bind(gst, "gst_parse_launch", [t.string(), t.buffer], t.object("full"));
const getByName = t.bind(gst, "gst_bin_get_by_name", [t.object(), t.string()], t.object("full"));
const getBus = t.bind(gst, "gst_element_get_bus", [t.object()], t.object("full"));
const setState = t.bind(gst, "gst_element_set_state", [t.object(), t.int32], t.int32);
const popFiltered = t.bind(
    gst,
    "gst_bus_timed_pop_filtered",
    [t.object(), t.biguint64, t.uint32],
    t.struct("full", { sharedLibrary: gst, freeFnName: "gst_mini_object_unref" }),
);
const connectClosure = t.bind(
    "libgobject-2.0.so.0",
    "g_signal_connect_closure",
    [t.object(), t.string(), t.boxed("GClosure", { sharedLibrary: "libgobject-2.0.so.0", getTypeFnName: "g_closure_get_type" }), t.boolean],
    t.biguint64,
);
const newThread = t.bind(
    glib,
    "g_thread_new",
    [t.string(), t.callback([t.buffer], t.buffer, { hasUserData: true, userDataIndex: 0, scope: "async" })],
    t.buffer,
);
const joinThread = t.bind(glib, "g_thread_join", [t.buffer], t.buffer);
const handoffCallback = t.callback([t.object(), t.buffer, t.object(), t.void], t.void, {
    scope: "notified",
    hasUserData: true,
    userDataIndex: 3,
    hasDestroy: true,
    destroyKind: "closureNotify",
});

type Pipeline = { pipeline: object; bus: object };

const launch = (handler: () => void): Pipeline => {
    const pipeline = wrapHandle(
        parseLaunch("fakesrc num-buffers=2 ! identity name=identity ! fakesink name=sink signal-handoffs=true", null) as
            ExternalObject<Handle>,
    );
    const identity = wrapHandle(getByName(getHandle(pipeline), "identity") as ExternalObject<Handle>);
    const sink = wrapHandle(getByName(getHandle(pipeline), "sink") as ExternalObject<Handle>);
    connectClosure(getHandle(identity), "handoff", toClosure(handler), false);
    connectSignal(sink, "handoff", { callback: handoffCallback, handler, isAfter: false });
    const bus = wrapHandle(getBus(getHandle(pipeline)) as ExternalObject<Handle>);
    setState(getHandle(pipeline), STATE_PLAYING);
    return { pipeline, bus };
};

const endOfStream = async ({ bus }: Pipeline): Promise<void> => {
    while (popFiltered(getHandle(bus), 0n, MESSAGE_EOS) === null) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
};

const stop = ({ pipeline }: Pipeline): void => {
    setState(getHandle(pipeline), STATE_NULL);
};

let ran = 0;
const running = launch(() => {
    ran++;
});
await endOfStream(running);
stop(running);
process.stdout.write(`RAN ${String(ran)}\n`);

const thrown: unknown[] = [];
process.on("uncaughtException", (error) => {
    thrown.push(error);
});
const throwing = launch(() => {
    throw new Error("handler failed");
});
await endOfStream(throwing);
stop(throwing);
process.stdout.write(`THREW ${String(thrown.length)}\n`);

let ranWhileBlocked = 0;
const blocked = launch(() => {
    ranWhileBlocked++;
});
const eos = popFiltered(getHandle(blocked.bus), 10n * NANOSECONDS_PER_SECOND, MESSAGE_EOS);
stop(blocked);
process.stdout.write(eos === null ? "NO EOS\n" : "EOS\n");

let ranInJoinedThread = 0;
const thread = newThread("gtkx-foreign-thread", () => {
    ranInJoinedThread++;
    return null;
});
process.stdout.write(`THREAD RETURNED ${String(joinThread(thread))}\n`);

keepAlive(true);
setTimeout(() => {
    process.stdout.write(`RAN WHILE BLOCKED ${String(ranWhileBlocked + ranInJoinedThread)}\n`);
    keepAlive(false);
    quit();
}, 200);
