---
title: "Streams"
description: "Connect GIO streams to Node.js streams and pipes."
---

# Streams

GIO reads and writes files, sockets and web requests through `Gio.InputStream` and `Gio.OutputStream`, while Node libraries work with [Node's streams](https://nodejs.org/api/stream.html). This page connects the two.

A `Gio.InputStream` is an async iterable of `Uint8Array` chunks. Read it with `for await`, pass it to Node's `pipeline` as a source, or turn it into a Node stream with `Readable.from(stream)`.

## Transforming a file

As its last stage, Node's [`pipeline`](https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options) takes an async function, which can write to a `Gio.OutputStream`:

```ts [src/compress.ts]
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";

const discard = async (output: Gio.OutputStream): Promise<void> => {
    const cancelled = new Gio.Cancellable();
    cancelled.cancel();
    await output.closeAsync(GLib.PRIORITY_DEFAULT, cancelled).catch(() => {});
};

const writeTo =
    (output: Gio.OutputStream) =>
    async (
        chunks: AsyncIterable<Uint8Array>,
        options?: { signal?: AbortSignal },
    ): Promise<void> => {
        try {
            for await (const chunk of chunks) {
                await output.writeAllAsync(chunk, GLib.PRIORITY_DEFAULT);
            }
            options?.signal?.throwIfAborted();
        } catch (error) {
            await discard(output);
            throw error;
        }

        await output.closeAsync(GLib.PRIORITY_DEFAULT);
    };

export const compress = async (source: Gio.File, target: Gio.File) => {
    const input = await source.readAsync(GLib.PRIORITY_DEFAULT);
    const output = await target.replaceAsync(
        null,
        false,
        Gio.FileCreateFlags.REPLACE_DESTINATION,
        GLib.PRIORITY_DEFAULT,
    );

    await pipeline(input, createGzip(), writeTo(output));
};
```

Keep the `discard` step, or a copy that fails can destroy the user's file. `replaceAsync` replaces the file when its stream closes, and a stream left open closes when JavaScript collects its object, so the file would later be replaced with the part that was written. Closing the stream with a canceled `Gio.Cancellable` keeps the old file. An aborted `AbortSignal` does not work here, because the call then rejects without closing the stream.

When `target` is a symbolic or hard link, only `REPLACE_DESTINATION` keeps the old file: without it, GIO empties the file before the copy starts. A copy that succeeds replaces the link with a regular file.

Where a library takes a `Writable`, pass `Duplex.from(writeTo(output))`. When that stream is destroyed, Node ends the loop without an error and aborts `signal`, so `writeTo` checks it before it closes the file.

## Passing a connection to a Node library

A library that takes a socket or another `Duplex`, such as the `sock` option of ssh2, can use a connection that GIO opened:

```ts [src/duplex-from.ts]
import { Duplex } from "node:stream";
import type * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";

export const duplexFrom = (connection: Gio.SocketConnection): Duplex => {
    const output = connection.getOutputStream();
    const controller = new AbortController();
    const chunks = connection.getInputStream().values(controller.signal);

    return new Duplex({
        allowHalfOpen: false,
        read() {
            chunks.next().then(
                ({ value }) => this.push(value ?? null),
                (error) => this.destroy(error),
            );
        },
        write(chunk, _encoding, done) {
            output
                .writeAllAsync(chunk, GLib.PRIORITY_DEFAULT, controller.signal)
                .then(() => done(), done);
        },
        final(done) {
            connection.getSocket().shutdown(false, true);
            done();
        },
        destroy(error, done) {
            controller.abort();
            connection
                .closeAsync(GLib.PRIORITY_DEFAULT)
                .then(() => done(error), done);
        },
    });
};
```

Closing the two streams of a connection leaves the connection open, so `destroy` closes the connection itself. It aborts the signal first, because a read can wait for data that never comes.

## Passing data to a GIO reader

An API that reads a `Gio.InputStream`, such as `WebKit.URISchemeRequest.finish`, takes `Gio.MemoryInputStream.newFromBytes(bytes)` for a body that you have in full. A body that is still arriving needs a pipe or, with `future.v3AsyncVfuncs`, a subclass of `Gio.InputStream` that [implements `vfuncReadAsync` and `vfuncSkip`](/guide/subclassing#asynchronous-virtual-functions). For the pipe, add `"GioUnix-2.0"` and `"GLibUnix-2.0"` to [`libraries`](/reference/@gtkx/config/index/type-aliases/Config#libraries):

```ts [src/input-from.ts]
import { Socket } from "node:net";
import { pipeline } from "node:stream/promises";
import type * as Gio from "@gtkx/gi/gio";
import * as GioUnix from "@gtkx/gi/giounix";
import * as GLibUnix from "@gtkx/gi/glibunix";

const FD_CLOEXEC = 1;

export const inputFrom = (
    source: AsyncIterable<Uint8Array>,
): Gio.InputStream => {
    const [, [readEnd = -1, writeEnd = -1]] = GLibUnix.openPipe(FD_CLOEXEC);
    const writer = new Socket({
        fd: writeEnd,
        readable: false,
        writable: true,
    });
    pipeline(source, writer).catch(console.error);

    return GioUnix.InputStream.new(readEnd, true);
};
```

The sample needs the [`v3ExactOutputTypes`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3exactoutputtypes) or [`v3UseGlitter`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3useglitter) flag, which new projects turn on; `openPipe` takes other arguments without them.

The pipe doesn't pass on errors. When the source fails, the reader gets the data so far and then the end of the stream, as if the body were complete. A subclass can throw the error instead.
