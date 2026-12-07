---
title: "Workers and Helper Processes"
description: "Run computation away from the UI thread and manage native work outside an application."
---

# Workers and Helper Processes

Move CPU-bound computation to a [Node worker](https://nodejs.org/api/worker_threads.html) so it doesn't block the interface. Native asynchronous I/O can stay on the application thread; [await it](/guide/calling-native-apis#async-operations) instead.

Don't split such work into idle callbacks instead. GLib idle work yields to Node's I/O and timers: while Node is busy, GTKX runs idle-priority work for about a quarter of a millisecond per event-loop turn on Node, and on Bun and Deno an idle callback in JavaScript runs at most once per turn, so a long job split into `GLib.idleAdd` steps slows to a crawl under I/O load.

## Moving work to a worker

Start the worker from the application and send its results back as messages:

```ts
import { Worker } from "node:worker_threads";

const worker = new Worker(new URL("./indexer.ts", import.meta.url));
worker.on("message", setRows);
```

Only one thread in a process can own GTKX's GLib integration, and in an application that is the main thread. A worker uses Node APIs and posts plain data to the main thread; it cannot import generated GI modules or make GTKX native calls.

For `gtkx build` to emit the worker, its URL must appear directly inside `new Worker(...)` and name the source file through a relative path.

During `gtkx dev` and Vitest, Node loads the worker's source directly, and `gtkx dev` restarts the app when a file the worker loaded changes. The worker's relative imports must name source files or [project files](#importing-files-in-a-worker), and its syntax must work with [Node's type stripping](https://nodejs.org/api/typescript.html#type-stripping). Exercise workers in tests as well as builds, since the production bundle can accept syntax that direct loading cannot.

For imports of TypeScript files, add `"allowImportingTsExtensions": true` to the scaffold's `compilerOptions`; it already uses `NodeNext` and `noEmit`. Add `"erasableSyntaxOnly": true` as well, so `tsc` rejects syntax that Node cannot strip, such as enums and parameter properties, which would otherwise fail with a `SyntaxError` only when the worker starts in `gtkx dev` or Vitest.

## Importing files in a worker

A worker imports project files with `?url`, `?raw` and `?inline`, as the main thread does; [Assets](/guide/assets#files-and-text) describes what each provides:

```ts
import { readFileSync } from "node:fs";
import captionsPath from "../../data/captions.txt?url";

const captions = readFileSync(captionsPath, "utf8");
```

During `gtkx dev` and Vitest, a worker started with its own `execArgv` must include `process.execArgv` to keep this support. `?resource`, `?icon` and `?font` make assets available to GTK, so import them from the main thread.

## Standalone workers that own GTKX

In a Node helper that is not a GTKX application, a worker can own GTKX instead of the main thread. A thread starts GTKX when it first loads GTKX code, such as `@gtkx/gi`, `@gtkx/react` or `@gtkx/i18n`, and a second thread that loads GTKX code fails during bootstrap. A helper whose main thread calls `t()` from `@gtkx/i18n` therefore owns GTKX on that thread, so keep `@gtkx/*` imports out of the main thread of a helper that hands GTKX to a worker, and post plain data between them:

```ts
import { Worker } from "node:worker_threads";

const [folder, output] = process.argv.slice(2);
const worker = new Worker(new URL("./thumbnailer.ts", import.meta.url), {
    workerData: { folder, output },
});
worker.on("message", (message) => {
    if (message === "cleanup-complete") void worker.terminate();
});
```

Before the parent terminates a worker that owns GTKX, the worker must:

1. Finish its native operations, or cancel them and await completion.
2. Disconnect signal handlers and remove other native callback registrations.
3. Call `quit()` from `@gtkx/runtime`.
4. Post a cleanup-complete message. The parent must call `worker.terminate()` only after it arrives.

`quit()` alone does not cancel pending operations or await their callbacks, and terminating a worker with live native work or registrations is unsupported.

## Callbacks from other threads

JavaScript runs only on the thread that owns GTKX, but some libraries call back from threads of their own. GStreamer calls pad probes and bus sync handlers, and emits signals such as `new-sample` on `appsink`, `pad-added` on `decodebin` and `about-to-finish` on `playbin`, from its streaming threads. When native code calls a JavaScript signal handler, callback or virtual function override from another thread, GTKX runs it on the main thread while the calling thread waits, so the library receives its return value and output parameters.

The calling thread also waits while the main thread runs other JavaScript, so keep such handlers short and avoid long synchronous work on the main thread while a stream plays. A handler must not wait for the thread that called it, as a pad probe that sets its own pipeline's state to `NULL` would.

When the main thread stays inside one native call for about 100 ms while such a call waits, GTKX skips the call, because that native call may be waiting for the calling thread, as `pipeline.setState(Gst.State.NULL)` waits for the streaming threads to stop. The library then carries on as if the handler did nothing: a skipped pad probe returns `Gst.PadProbeReturn.PASS`, a skipped bus sync handler returns `Gst.BusSyncReply.PASS`, a virtual function override runs the implementation it overrides, and other calls return zero, `false` or `null`. GTKX logs a GLib warning once per handler:

```text
Gtkx-WARNING **: The JavaScript handler for signal 'new-sample' on GstAppSink 0x55d0c2a1e0f0 was called on another thread and was skipped. …
```

Gapless playback is the common case. Set the next track's URI from `about-to-finish`, as a C player does, and `playbin` or `playbin3` switches to it without a gap. No GIR file describes these elements, so connect the handler with `GObject.signalConnectClosure`:

```ts
import * as GObject from "@gtkx/gi/gobject";
import * as Gst from "@gtkx/gi/gst";

const tracks = [
    "file:///music/01.ogg",
    "file:///music/02.ogg",
    "file:///music/03.ogg",
];
const player = Gst.ElementFactory.make("playbin", "player");
if (player === null)
    throw new Error("GStreamer's playbin element is not installed");

GObject.signalConnectClosure(
    player,
    "about-to-finish",
    () => {
        const next = tracks.shift();
        if (next !== undefined) player.setProperty("uri", next);
    },
    false,
);
player.setProperty("uri", tracks.shift() ?? null);
player.setState(Gst.State.PLAYING);
```

## Keeping a helper process alive

An application element, normally `AdwApplication`, keeps the Node event loop alive automatically. A pending promise from a GTKX method, such as `file.loadContentsAsync()`, keeps the process alive until it settles, as Node's own promise APIs do, so a plain Node helper can await GIO work, and an application's entry can await it before it mounts.

GLib sources and signal handlers do not keep the process alive. A helper that waits for a `GLib.timeoutAdd` callback, a bus watch or a signal must hold the event loop with `keepAlive` from `@gtkx/runtime` until it has what it waits for:

```ts
import * as GLib from "@gtkx/gi/glib";
import { keepAlive } from "@gtkx/runtime";

keepAlive(true);
try {
    await new Promise<void>((resolve) => {
        GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, 500, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
} finally {
    keepAlive(false);
}
```

`keepAlive` is a switch for the current JavaScript environment. Coordinate overlapping operations and release it after the last one.
