---
title: "Workers and Helper Processes"
description: "Run computation away from the UI thread and manage native work outside an application."
---

# Workers and Helper Processes

Move CPU-bound computation to a [Node worker](https://nodejs.org/api/worker_threads.html) so it doesn't block the interface. Native asynchronous I/O can stay on the application thread; [await it](/guide/calling-native-apis#async-operations) instead.

Don't split such work into idle callbacks. GLib's idle work gives way to Node's I/O and timers, so a job split into `GLib.idleAdd` steps slows to a crawl while Node is busy.

## Moving work to a worker

Start the worker from the application and send its results back as messages:

```ts
import { Worker } from "node:worker_threads";

const worker = new Worker(new URL("./indexer.ts", import.meta.url));
worker.on("message", setRows);
```

Write the URL directly inside `new Worker(...)`, with a relative path to the worker's source file, so that `gtkx build` finds the worker and emits it.

Only one thread in a process can use GTKX, and in an application that is the main thread. A worker uses Node APIs and posts plain data to the main thread; it cannot import generated GI modules or call native functions.

A library that starts the workers itself, such as poolifier, takes the path of your worker's file. Import it with [`?worker&url`](/reference/@gtkx/cli/env/_worker_url/):

```ts
import { FixedThreadPool } from "poolifier";
import squarePath from "./square.ts?worker&url";

const pool = new FixedThreadPool<number, number>(2, squarePath);
```

During `gtkx dev` and Vitest, Node loads the worker's source directly, so its syntax must work with [Node's type stripping](https://nodejs.org/api/typescript.html#type-stripping). Add these options to the scaffold's `compilerOptions`: `"allowImportingTsExtensions": true` for imports that name `.ts` files, and `"erasableSyntaxOnly": true`, so that `tsc` rejects syntax that Node cannot strip, such as enums and parameter properties.

## Importing files in a worker

A worker imports files with `?url`, `?raw` and `?inline`, and the [`virtual:gtkx-config`](/guide/configuration-and-codegen) module, as the main thread does. [Assets](/guide/assets#files-and-text) describes what each query provides:

```ts
import { readFileSync } from "node:fs";
import captionsPath from "../../data/captions.txt?url";

const captions = readFileSync(captionsPath, "utf8");
```

`?resource`, `?icon` and `?font` make assets available to GTK, so import them from the main thread.

If you start a worker or a child process with its own `execArgv`, include `process.execArgv` in it. `gtkx dev` and Vitest need those arguments to load the source and its imports.

## Workers in a component library

A [component library](/guide/workspaces#component-libraries) names its worker by the `.js` name that `tsc` gives it, as in `new Worker(new URL("./worker.js", import.meta.url))`, because [`gtkx build`](/guide/cli#gtkx-build) compiles a library with `tsc`, which leaves the URL unchanged. Use `.js` names in `?worker&url` imports and in the worker's own relative imports as well.

## Child processes

An app can run a Node program as a child process, such as a language server or a long export. Start it with `fork`, and `gtkx build` bundles it as it bundles a worker:

```ts
import { fork } from "node:child_process";

const child = fork(new URL("./exporter.ts", import.meta.url));
child.on("message", setProgress);
```

The URL must appear directly inside `fork(...)`, or inside `fileURLToPath(...)` there, as in `fork(fileURLToPath(new URL("./exporter.ts", import.meta.url)))`. A child has the same [imports](#importing-files-in-a-worker) as a worker.

A child is a separate process with its own event loop, so it can import GTKX itself, for example to run a GStreamer pipeline away from the application's main loop, which a worker cannot do. It shares no memory with the app, so exchange plain data with `process.send()` in the child and `child.on("message")` in the app.

For a service that keeps running after the app exits, detach the child and close the channel that `fork` opens to it:

```ts
import { fork } from "node:child_process";

const service = fork(new URL("./service.ts", import.meta.url), {
    detached: true,
    stdio: ["ignore", "inherit", "inherit", "ipc"],
});
service.disconnect();
service.unref();
```

To collect what a child prints, as `execFile` does, pipe its standard output:

```ts
import { fork } from "node:child_process";
import { text } from "node:stream/consumers";

const report = fork(new URL("./report.ts", import.meta.url), {
    stdio: ["ignore", "pipe", "inherit", "ipc"],
});

if (report.stdout !== null) {
    showReport(await text(report.stdout));
}
```

## Standalone workers that own GTKX

In a Node helper that is not a GTKX application, a worker can own GTKX instead of the main thread. The first thread that loads a `@gtkx/*` module owns GTKX, so keep those imports out of the main thread and post plain data between the two:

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
3. Call `quit()` from `@gtkx/runtime`, which does neither of these by itself.
4. Post a cleanup-complete message. The parent must call `worker.terminate()` only after it arrives.

Terminating a worker with live native work or registrations is unsupported.

## Callbacks from other threads

Some libraries call back from threads of their own. GStreamer, for example, calls pad probes and bus sync handlers from its streaming threads, and emits signals such as `new-sample` on `appsink` there. GTKX runs such a handler on the main thread while the calling thread waits, so the library receives its return value.

The calling thread also waits while the main thread runs other JavaScript, so keep such handlers short, and avoid long synchronous work on the main thread while a stream plays. A handler must not wait for the thread that called it, as a pad probe that sets its own pipeline's state to `NULL` would.

When the main thread stays inside one native call for about 100 ms while such a call waits, GTKX skips the call and logs a warning, because that native call may itself be waiting for the calling thread. The library then carries on as if the handler did nothing. Stopping a pipeline is the common case: clear a bus sync handler with `bus.setSyncHandler(null)` before `pipeline.setState(Gst.State.NULL)`, or the state change takes about 100 ms longer for each streaming thread.

Gapless playback depends on such a handler. Set the next track's URI from `about-to-finish`, and `playbin` or `playbin3` switches to it without a gap. No GIR file describes these elements, so name the signal with [`GObject.undeclared`](/guide/native-state#names-no-gir-declares):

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

player.on(GObject.undeclared("about-to-finish"), () => {
    const next = tracks.shift();
    if (next !== undefined) player.setProperty("uri", next);
});
player.setProperty("uri", tracks.shift() ?? null);
player.setState(Gst.State.PLAYING);
```

## Keeping a helper process alive

An application element, normally `AdwApplication`, keeps the Node event loop alive, and so does a pending promise from a GTKX method. GLib sources and signal handlers do not. A helper that waits for a `GLib.timeoutAdd` callback, a bus watch or a signal must hold the event loop with [`keepAlive`](/reference/@gtkx/runtime/functions/keepAlive) from `@gtkx/runtime` until it has what it waits for:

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
