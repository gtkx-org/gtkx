---
title: "Calling Native APIs"
description: "Await and cancel native operations, connect GIO and Node streams, and pass GTypes, GValues, variants and integers to the generated bindings."
---

# Calling Native APIs

Most generated methods take and return plain JavaScript values. Operations that finish later return promises, and a few native types, such as GTypes, GValues, variants and integers, follow the rules below.

## Async operations

GTKX turns compatible GIR async/finish pairs into promise-returning methods. Await the method and handle failures with `try`/`catch`.

The promise resolves to what the finish function returns: one value directly, several as a tuple. When a finish function that can fail returns a success boolean along with output values, the promise drops the boolean, because failure rejects instead. For example, `loadContentsAsync` resolves to `[contents, etag]` and `replaceContentsAsync` to the new etag. A finish function that returns only a boolean still resolves to it, and calling a finish method such as `loadContentsFinish` yourself returns its full native tuple.

Check the generated signature for the libraries your project binds. Not every method ending in `Async` returns a promise. A method that an earlier release bound with only a callback, such as `copyAsync`, still accepts that callback as its last argument until 3.0, but that form is deprecated: leave the callback out and await the result.

### Awaiting async operations

Create the file dialog through JSX and keep its instance in a callback ref. The portal gives the non-widget object React ownership without placing it inside the button, and [`useParentWindow`](/reference/@gtkx/react/index/functions/useParentWindow) supplies the window the dialog opens over. The dialog is not modal, so the window still takes input while it is open, and an `AbortController` lets the second button cancel it:

```tsx
import type * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton, GtkFileDialog } from "@gtkx/jsx/gtk";
import { createPortal, rootElement, useParentWindow } from "@gtkx/react";
import { useState } from "react";

type OpenButtonProps = {
    onFile: (file: Gio.File) => void;
    onError: (error: unknown) => void;
};

const OpenButton = ({ onFile, onError }: OpenButtonProps) => {
    const parentWindow = useParentWindow();
    const [dialog, setDialog] = useState<Gtk.FileDialog | null>(null);
    const [opening, setOpening] = useState<AbortController | null>(null);

    const open = async (fileDialog: Gtk.FileDialog) => {
        const controller = new AbortController();
        setOpening(controller);

        try {
            onFile(await fileDialog.open(parentWindow, controller.signal));
        } catch (error) {
            const isExpected =
                controller.signal.aborted || Gtk.DialogError.isDismissal(error);

            if (!isExpected) {
                onError(error);
            }
        }

        setOpening(null);
    };

    return (
        <>
            {createPortal(<GtkFileDialog modal={false} ref={setDialog} />, rootElement)}
            <GtkButton
                iconName="document-open-symbolic"
                sensitive={dialog !== null && opening === null}
                onClicked={() => {
                    if (dialog) void open(dialog);
                }}
            />
            <GtkButton
                iconName="process-stop-symbolic"
                sensitive={opening !== null}
                onClicked={() => opening?.abort()}
            />
        </>
    );
};
```

Dismissing this dialog rejects with `Gtk.DialogError.DISMISSED`. `Gtk.DialogError.isDismissal(error)` recognizes that code and `CANCELLED`; for other expected outcomes, match the generated domain and code. Pass the remaining failures to the application's error handling. Outside production, the rejection's `cause` holds the stack of the call that started the operation, unless the error already has a cause.

### Cancelling async operations

<span id="cancellation-with-gio-cancellable"></span>Pass an `AbortSignal` where a promisified method takes its `Gio.Cancellable`, as you would pass one to `fetch`. Aborting the signal cancels the native operation, and the promise rejects with the signal's `reason`: a `DOMException` named `AbortError`, unless you passed `abort()` a reason of your own. In an effect, abort the controller in the cleanup, as [Ending work on unmount](/guide/application-lifecycle#ending-work-on-unmount) shows for `fetch`.

A `Gio.Cancellable` still works. Cancelling one rejects the promise with the library's own error: GIO operations report `Gio.IOErrorEnum.CANCELLED`, and GTK dialogs `Gtk.DialogError.CANCELLED`. A cancelled instance stays cancelled, so an operation needs a fresh one.

A `for await` loop over a `Gio.InputStream` or a `Gio.FileEnumerator` waits for each read, so breaking out of it cannot end a read that never finishes. To end such a loop, for example when the component that reads a subprocess unmounts, iterate over `stream.values(signal)` and abort the signal. The loop closes the stream before it throws.

### Passing streams between GIO and Node

A `Gio.InputStream` is an async iterable, so Node's [`pipeline`](https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options) takes it as a source, and `Readable.from(stream)` turns it into a Node stream. The chunks are `Uint8Array`, not `Buffer`. As its last stage, `pipeline` takes an async function, which can write to a `Gio.OutputStream`:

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
    async (chunks: AsyncIterable<Uint8Array>): Promise<void> => {
        try {
            for await (const chunk of chunks) {
                await output.writeAllAsync(chunk, GLib.PRIORITY_DEFAULT);
            }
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
        Gio.FileCreateFlags.NONE,
        GLib.PRIORITY_DEFAULT,
    );

    await pipeline(input, createGzip(), writeTo(output));
};
```

Keep the `discard` step. `replaceAsync` replaces the file when its stream closes, and a stream left open closes when JavaScript collects its object, so a copy that failed would later replace the file with the part it wrote. Closing with a cancelled `Gio.Cancellable` keeps the old file. An `AbortSignal` that has already aborted does not work here, because the call then rejects without closing the stream.

Where a library takes a `Writable`, pass `Duplex.from(writeTo(output))`. A library that takes a socket or another `Duplex`, such as the `sock` option of ssh2, can use a connection that GIO opened:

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

An API that reads a `Gio.InputStream`, such as `WebKit.URISchemeRequest.finish`, takes `Gio.MemoryInputStream.newFromBytes(bytes)` for a body you have in full. A body that is still arriving needs a pipe. Add `"GioUnix-2.0"` and `"GLibUnix-2.0"` to [`libraries`](/reference/@gtkx/config/index/type-aliases/Config#libraries):

```ts [src/input-from.ts]
import { Socket } from "node:net";
import { pipeline } from "node:stream/promises";
import type * as Gio from "@gtkx/gi/gio";
import * as GioUnix from "@gtkx/gi/giounix";
import * as GLibUnix from "@gtkx/gi/glibunix";

const FD_CLOEXEC = 1;

export const inputFrom = (source: AsyncIterable<Uint8Array>): Gio.InputStream => {
    const [, [readEnd = -1, writeEnd = -1]] = GLibUnix.openPipe(FD_CLOEXEC);
    const writer = new Socket({ fd: writeEnd, readable: false, writable: true });
    pipeline(source, writer).catch(console.error);

    return GioUnix.InputStream.new(readEnd, true);
};
```

The pipe carries no errors: when the source fails, the reader gets the data so far and then the end of the stream, as if the body were complete. Without the [`v3ExactOutputTypes`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3exactoutputtypes) flag, which new projects turn on, `openPipe` writes the descriptors into an array you pass as its first argument, such as `new Int32Array(2)`.

### Loading images

A `GtkPicture` or `GtkImage` decodes the file in its `file` prop on the main thread while React commits, so the window cannot draw while a scrolling list or grid decodes the images of the rows it binds. The asynchronous functions of `GdkPixbuf.Pixbuf` read the file in the background but decode it on the main thread too. Load the image with [glycin](https://gnome.pages.gitlab.gnome.org/glycin/) instead, which decodes it in another process.

Install glycin's development package, `glycin-gtk4-devel` on Fedora or `libglycin-gtk4-2-dev` on Ubuntu, and add `"Gly-2"` and `"GlyGtk4-2"` to [`libraries`](/reference/@gtkx/config/index/type-aliases/Config#libraries):

```ts [src/use-texture.ts]
import type * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as Gly from "@gtkx/gi/gly";
import * as GlyGtk4 from "@gtkx/gi/glygtk4";
import { useEffect, useState } from "react";

const loadTexture = async (path: string, signal: AbortSignal) => {
    const loader = Gly.Loader.new(Gio.File.newForPath(path));
    const image = await loader.loadAsync(signal);

    return GlyGtk4.frameGetTexture(await image.nextFrameAsync(signal));
};

export const useTexture = (path: string) => {
    const [loaded, setLoaded] = useState<{
        path: string;
        texture: Gdk.Texture;
    } | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        loadTexture(path, controller.signal).then(
            (texture) => setLoaded({ path, texture }),
            (error: unknown) => {
                if (!controller.signal.aborted) console.error(error);
            },
        );

        return () => controller.abort();
    }, [path]);

    return loaded?.path === path ? loaded.texture : null;
};
```

Pass the texture to a `GtkPicture` as `paintable={useTexture(path)}`. It has the image's full size, as with `file`, so the texture of a 12-megapixel photo takes about 36 MB for as long as a component or a cache holds it.

### Awaiting a signal

Some operations report their end through a signal rather than a promise. [`once`](/reference/@gtkx/runtime/functions/once) from `@gtkx/runtime` returns a promise of the next emission's arguments, as Node's [`events.once`](https://nodejs.org/api/events.html#eventsonceemitter-name-options) does for an event, and disconnects its handlers when the promise settles. It takes an `AbortSignal` to stop waiting. Check the current state first, because `once` waits only for later emissions:

```ts
import type * as Gtk from "@gtkx/gi/gtk";
import { once } from "@gtkx/runtime";

const prepared = async (stream: Gtk.MediaStream, signal: AbortSignal) => {
    if (!stream.isPrepared()) {
        await once(stream, "notify::prepared", { signal });
    }
};
```

A `filter` waits for the first emission it accepts, and `rejectOn` names another signal of the object that rejects the promise when it comes first, with the first `GLib.Error` among its arguments. Loading a page into a `WebKit.WebView` ends with `load-changed` reporting `FINISHED` or with `load-failed`:

```ts
import * as WebKit from "@gtkx/gi/webkit";
import { once } from "@gtkx/runtime";

const load = async (view: WebKit.WebView, html: string) => {
    view.loadHtml(html, "about:blank");
    await once(view, "load-changed", {
        filter: (event) => event === WebKit.LoadEvent.FINISHED,
        rejectOn: "load-failed",
    });
};
```

The filter runs inside the handler, so it sees every emission, while a loop that awaits `once` again misses an emission that follows another in the same turn. The handlers `once` connects return nothing, so a signal that asks its handlers for an answer gets the default one: after `load-failed`, WebKit still shows its error page. To keep it from showing, connect a handler that returns `true` after calling `once`: returning `true` ends the emission, so a handler connected before `once` would keep `once` from seeing `load-failed`.

### Calls that run their own main loop

A few calls return only when a dialog closes or a loop quits, and run GLib's main loop themselves until then: `Gtk.PrintOperation.run` without `allowAsync`, `WebKit.PrintOperation.runDialog` and `GLib.MainLoop.run`. GTK still draws and calls your signal handlers, but Node's event loop stands still. Timers, network requests and promises wait, and so do React updates, except those that a handler commits with [`flushSync`](/reference/@gtkx/react/index/functions/flushSync). A download, for example, stalls behind the open dialog.

Use an asynchronous call instead. A web page's `window.print()` opens WebKit's dialog with such a loop, so handle `onPrint` and ask for the settings with `Gtk.PrintDialog`:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import type * as WebKit from "@gtkx/gi/webkit";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { useParentWindow } from "@gtkx/react";
import type { Ref } from "react";

const print = async (
    operation: WebKit.PrintOperation,
    window: Gtk.Window | null,
): Promise<void> => {
    try {
        const setup = await new Gtk.PrintDialog().setup(window);
        operation.setPrintSettings(setup.getPrintSettings());
        operation.setPageSetup(setup.getPageSetup());
        operation.print();
    } catch (error) {
        if (!Gtk.DialogError.isDismissal(error)) console.error(error);
    }
};

export const PageView = ({ ref }: { ref: Ref<WebKit.WebView | null> }) => {
    const parentWindow = useParentWindow();

    return (
        <WebKitWebView
            ref={ref}
            onPrint={(operation) => {
                void print(operation, parentWindow);
                return true;
            }}
        />
    );
};
```

To print from a button of your own, pass `print` a `new WebKit.PrintOperation({ webView })`.

### Callback-only methods and external finish owners

A method whose finish function codegen cannot pair stays callback-based, and its declaration names the annotated finish owner. Follow that library's async contract and finish the result on its actual owning instance; see [Gio.AsyncResult](https://docs.gtk.org/gio/iface.AsyncResult.html) for the native completion model.

## Passing a GType

GTKX accepts a registered class wherever a binding takes a GType:

```ts
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";

const isWidget = GObject.typeIsA(Gtk.Label, Gtk.Widget);
```

Generated classes and interfaces, and subclasses registered with `registerClass`, can be passed this way. A plain JavaScript subclass that skipped `registerClass` has no GType of its own, and passing it throws a `TypeError`. GTypes returned by bindings or passed to signal handlers remain `bigint` values. A `bigint` passed as a GType must be 0 or the id of a registered type: any other value throws.

Generated enumerations, flags and error domains whose type is registered with GObject can be passed the same way, and carry their GType as `__type__`, like classes. Reading it registers the type, so use it rather than `GObject.typeFromName`, which finds a type only once something has registered it. JSX props that take a GType accept the `__type__` value, and the class or enumeration itself under the [`v3WiderPropTypes`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3widerproptypes) flag:

```tsx
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwEnumListModel } from "@gtkx/jsx/adw";

const isEnum = GObject.typeIsA(Gtk.SortType, GObject.TYPE_ENUM);
const orders = <AdwEnumListModel enumType={Gtk.SortType.__type__} />;
```

A GType that GObject rejects for a construct property, such as the `0n` `typeFromName` returns for a type nobody registered, throws a `RangeError` instead of constructing the object without it.

## Passing a GValue

When a binding takes a `GObject.Value`, pass the JavaScript payload and GTKX infers its type: a string becomes a `gchararray`, a number a `gint` or `gdouble`, and an object its own class's type. For example, a `GtkDragSource` can use this `onPrepare` handler:

```ts
import * as Gdk from "@gtkx/gi/gdk";

const prepareDrag = () => Gdk.ContentProvider.newForValue("Copied text");
```

`onPrepare` returns its provider synchronously, so the handler creates it directly. Create long-lived GObjects through JSX.

`Gtk.Accessible`'s `updateState`, `updateProperty` and `updateRelation` take each payload's type from its attribute instead, so `true` for `SELECTED` and an array of widgets for `LABELLED_BY` need no hand-built value.

When the operation needs a type inference cannot select, such as an enumeration, an interface or a parent class, initialize a `GObject.Value` yourself. Clipboards and drop targets match content by GType, and GTK offers other apps a file or a texture only in a value of type `GFile` or `GdkTexture`. A file passed directly is offered as its implementation class, `GLocalFile`, and a texture as its own class, such as `GdkMemoryTexture`, so no other app can paste or receive either. Declare the type instead, here `Gio.File`, or `Gdk.Texture` for a texture:

```ts
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";

const fileProvider = (file: Gio.File) => {
    const value = new GObject.Value();
    value.init(Gio.File);
    value.setObject(file);

    return Gdk.ContentProvider.newForValue(value);
};
```

A binding that fills a value, such as `Gdk.ContentProvider.getValue`, takes a `GObject.Value` you create; its documentation says whether to initialize it first. A content deserializer registered with `Gdk.contentRegisterDeserializer` stores the object it read with `setValue` before it calls `returnSuccess`. A content serializer registered with `Gdk.contentRegisterSerializer`, and a `Gdk.ContentProvider` subclass in `vfuncWriteMimeTypeAsync`, must close the stream once it has written the data: the stream stays open until JavaScript collects its object, and the app that reads the data waits until then. Signal handlers receive the value object rather than its payload, or the payload under the [`v3SignalHandlerArguments`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3signalhandlerarguments) future flag.

For nullable value parameters, `null` means no value object. To represent a typed null payload, create a value with the required type and set its payload to null.

## GVariant values

Construct a variant with `new Variant(signature, value)` from `@gtkx/gi/glib`, as in GJS. Variants expose the [GJS unpacking methods](https://gjs.guide/guides/glib/gvariant.html#unpacking-variants).

GTKX keeps signed and unsigned 64-bit values as `bigint` to preserve their full precision. Construction accepts `bigint` or safe integer numbers for those types.

## Generated return values

Returned byte arrays are copies typed `Uint8Array<ArrayBuffer>`, which web APIs such as `Blob` and `crypto.subtle` accept. Byte inputs accept `Uint8Array`, `Uint8ClampedArray` or `number[]`. A call also accepts a string for a byte array and encodes it as UTF-8, as GJS does, and a `GLib.Bytes` parameter also accepts a `Uint8Array`, which the call copies into new bytes. A synchronous call reads and writes a typed array's memory while it runs, and an asynchronous call copies it first. A synchronous call that can run JavaScript before it returns, such as one that takes a callback, an object or a record, instead works on a copy of a view of an `ArrayBuffer` and writes what the callee changed back into the view; it throws if the view it changed was detached or shrunk meanwhile. A view of a `SharedArrayBuffer`, which cannot be detached or shrunk, is always read and written directly. A returned `GObject.Value` is unpacked to its payload, typed as `unknown`. Inout records and boxed values are updated in place rather than repeated in the return value. [Async operations](#async-operations) covers what promisified operations resolve to.

## Creating records

`new` calls a record's own `new` constructor when it has one: `new GLib.VariantType("s")` calls `GLib.VariantType.new("s")`. Any other struct, apart from [`GObject.Value`](#passing-a-gvalue), can be created with `new` only when it holds no pointer field, such as `Gdk.RGBA` or `HarfBuzz.font_extents_t`. Its memory starts zero-filled, a props object sets its public fields, as in `new Gdk.RGBA({ red: 1, alpha: 1 })`, and the wrapper frees it when it is collected.

A struct that holds a pointer, such as `GLib.Queue`, `Json.ObjectIter` or `Gtk.RecentData`, cannot be created with `new`, because a zero-filled pointer is `NULL`. Get one from a function of its library that returns it, or use the JavaScript equivalent: an array instead of a `GLib.Queue`, and `Json.Object.getMembers()` instead of a `Json.ObjectIter`. `Gtk.RecentManager.addFull` takes a plain object with the fields of a `Gtk.RecentData`.

A function that fills such a struct in memory the caller provides, such as `GObject.signalQuery` or `GstRtp.RTPBuffer.map`, allocates the struct itself and returns it with its other results:

```ts
import * as Gst from "@gtkx/gi/gst";
import * as GstRtp from "@gtkx/gi/gstrtp";

const readSequence = (buffer: Gst.Buffer): number | null => {
    const [mapped, rtp] = GstRtp.RTPBuffer.map(buffer, Gst.MapFlags.READ);
    if (!mapped) {
        return null;
    }
    const sequence = rtp.getSeq();
    rtp.unmap();
    return sequence;
};
```

A struct that maps memory ends when you unmap it, and when its mapping fails: every later use of it throws, as does every later use of a struct that points into it, such as a `GstRtp.RTCPPacket` from `GstRtp.RTCPBuffer.getFirstPacket`.

A record also ends when you pass it to a call that needs the only reference to it: `Gst.Toc.appendEntry`, `Gst.TocEntry.appendSubEntry` and `Gst.BufferPool.releaseBuffer`. Finish an entry before you append it, sub-entries included, since every later use of it throws. Other calls that take a record over leave yours usable.

## Records passed to callbacks

A record that a signal handler or callback receives stays valid until the handler returns. Until then the handler may pass it on, for example to an emission it starts, but storing it where it would outlive the handler, such as in a pointer property, throws. Reference-counted records, such as `WebKit.ScriptMessageReply` and GStreamer mini objects with a `ref` method like `Gst.Message`, and `GLib.Error` are the exception: the handler may keep one and use it later, for example to answer once an asynchronous operation finishes or to read a message after an `await`. A virtual method may keep them too, except a GStreamer mini object that it receives without taking it over, such as the `Gst.Buffer` of `GstTag.TagDemux.vfuncParseTag`: an element may write to one only while nothing else references it, so a virtual method borrows it like any other record. So does a callback whose caller writes to the mini object while it runs, such as the `Gst.Buffer` that `Gst.Buffer.foreachMeta` walks, and every callback or signal handler that receives a `Gst.Query`, such as a pad query function or a `propose-allocation` handler, so that it can answer the query before it returns. A pad probe borrows the query that `Gst.PadProbeInfo.getQuery()` returns in the same way. To keep one, keep a copy, such as the one `Gst.Buffer.copyDeep()` or `Gst.Caps.copy()` returns. A record without a copy method, such as `Gdk.Rectangle`, is kept by creating a new one from its fields inside the handler. For example, to show a menu of your own for a `<select>` in a web page:

```tsx
<WebKitWebView
    onShowOptionMenu={(menu, { x, y, width, height }) => {
        const pointingTo = new Gdk.Rectangle({ x, y, width, height });
        setOptionMenu({ menu, pointingTo });
        return true;
    }}
/>
```

A signal that declares a record parameter with `G_SIGNAL_TYPE_STATIC_SCOPE`, such as the iterators of `GtkTextView::extend-selection` and `GtkTextBuffer::insert-text`, passes the emitter's own record, so a handler's changes to it reach the code that emitted the signal. `emit` passes your record to such a parameter in the same way, so after the following call `start` and `end` bound the word around offset 8:

```ts
const start = buffer.getIterAtOffset(8);
const end = buffer.getIterAtOffset(8);
view.emit("extend-selection", Gtk.TextExtendSelection.WORD, buffer.getIterAtOffset(8), start, end);
```

GObject copies a record that any other signal parameter receives, so changes to it stay with the copy. A handler connected through a name marked with `GObject.undeclared` receives the same records as any other handler, except that it may keep a copied record and use it later.

## Callbacks without a declared signature

Some parameters are declared only as a `GObject.Callback`, because the library learns at run time how to call the function. GTKX calls it with no arguments and discards its result, as GJS does, even where the library's documentation describes arguments and a result. A function made with `JavaScriptCore.Value.newFunction` can therefore only tell the app that a script called it. Create it with `GObject.TYPE_NONE` and no parameter types, because with a return type the script gets `0` or `null` without an error. To exchange values with a web page, use a [script message handler](https://webkitgtk.org/reference/webkitgtk/stable/method.UserContentManager.register_script_message_handler_with_reply.html) instead.

## Passing integers

Integer parameters, properties and vfunc results take whole numbers within their native type's range. GTKX throws a `RangeError` for any other number, such as `pango_font_description_set_size: argument "size": Value 10922.4 is not an integer, int32 expects a whole number`, where GJS truncates a fractional number silently. Code ported from GJS that computes sizes or positions with fractional arithmetic must round each value before passing it:

```ts
import * as Pango from "@gtkx/gi/pango";

const shrinkFont = (description: Pango.FontDescription, size: number) =>
    description.setSize(Math.round(size * 0.8));
```

The same applies to sizes a [vfunc returns](/guide/subclassing#subclass-virtual-methods) and to fields of records such as `Gdk.Rectangle`. Use `Math.trunc` to keep GJS's behavior exactly.

JSX props are the exception: GTKX truncates a number toward zero for an integer property and clamps it to the property's range, so values computed by layout code or a spring fit.

## Text offsets and string lengths

GTK, Pango and JavaScript count the same text in different units, which agree only while the text is ASCII:

- An offset or position in GTK, such as `cursorPosition` or the arguments of `selectRegion` and `getIterAtOffset`, counts Unicode characters.
- An index in a JavaScript string counts UTF-16 code units. An emoji is one character and two units.
- An index in Pango or a `Gtk.TextIter`, such as `getLineIndex`, counts UTF-8 bytes, and so does the length that some functions take beside a string.

Code that slices a string at a GTK offset therefore passes tests with plain text and cuts in the wrong place after an emoji. Spreading a string gives its characters, so convert through them:

```ts
export const indexAtOffset = (text: string, offset: number): number =>
    [...text].slice(0, offset).join("").length;

export const offsetAtIndex = (text: string, index: number): number =>
    [...text.slice(0, index)].length;
```

`Buffer.byteLength(text.slice(0, index))` gives the index in bytes. To read the text before the cursor, ask GTK, which needs no conversion: `entry.getChars(0, entry.getPosition())`. For a length beside a string, pass `-1`, which stands for the whole string: `text.length` cuts off the end of a text that is not ASCII.

## Reading embedded records

A record or union field that embeds another record by value, such as `Pango.Item.analysis` or the members of a `Poppler.Action` (`action.any.title`), reads as a view into the parent's memory, as in GJS:

```ts
import * as Pango from "@gtkx/gi/pango";

const isRightToLeft = (item: Pango.Item) => item.analysis.level % 2 === 1;
```

A view reflects later changes to the parent and keeps the parent alive while it is reachable. A view of a value lent to a callback expires with that value when the callback returns. When the embedded record holds pointers, the field is read-only, because copying a whole record would alias pointers the parent already owns.

A field that holds a string or points to an object, an interface or another record, such as `GdkPixbuf.PixbufFormat.name`, `Pango.Analysis.font` or `Pango.GlyphItem.item`, is read-only as well, because the introspection data does not say whether the record owns what the field points to. Set such a value through the functions of its library, such as `Pango.attrFontDescNew` in place of assigning `Pango.AttrFontDesc.desc`.

Any field that holds a pointer, such as `GObject.ParamSpecString.defaultValue`, reads as `null` while the pointer is `NULL`, and its type includes `null`, because the introspection data does not say which fields are always set.

Every field of a reference-counted record, one with a `ref` method such as `Gio.DBusInterfaceInfo` or `Pango.LayoutLine`, is read-only and takes no value at construction, because every holder shares the instance and the library keeps its reference count among the fields. Fields the library leaves to the caller, such as the timestamps and offsets of `Gst.Buffer`, stay writable and are taken at construction. The count of an array a record points to, such as `Pango.GlyphString.numGlyphs`, is read-only and takes no value at construction, because the library reads that many elements. Change the other fields of such records through the functions of their library.

The fields of a record that a call releases, or fills only when it succeeds, such as `Gst.MapInfo` and `GstVideo.VideoFrame`, are read-only, because the library reads them back when the record is released. The tag of a union, and the tag each of its members starts with, such as `Poppler.Action.type`, are read-only too, because the tag says which member the memory holds.

A union holds one member at a time, so a member that holds only numbers, booleans, enumerations and records of those reads whatever the memory holds. A member that holds a string or a pointer, or embeds a record that does, reads only while the union's tag selects it, for the unions whose tag values GTKX maps to members, GTK 3's `Gdk.Event` and `Poppler.Action`: `action.uri` reads while `action.type` is `Poppler.ActionType.URI` and throws otherwise. A member whose fields every member begins with, such as `action.any`, always reads. Any other such member has no getter, such as `GLib.TokenValue.vString`.

## Records a library keeps

A struct that GTKX cannot copy, because it holds pointers or its library names no copy function, is read where its library keeps it when a function returns it without handing it over, such as the result of `GObject.enumGetValue` or the elements of `Gst.ElementFactory.getStaticPadTemplates()`, and when a field points to it, such as `GdkPixbuf.PixbufFormat.signature`. A record a callback receives is read where its caller keeps it as well, except a `GLib.Error` or a reference-counted record, which the callback receives a copy of or a reference to, unless it is a GStreamer mini object a virtual method or callback borrows. Such a record is a view of the library's memory. Assigning a field of a view throws, as does assigning a field of a record the view embeds or points to, or an element of an array it points to, and its type is `ReadonlyView<T>`, which `@gtkx/runtime` exports. Its methods work as they do in C, except that a view its library lends through a pointer to `const` cannot be passed where a function takes the record without `const`. To change such a record, change a copy, such as the one a boxed record's `copy()` returns.

Some records a library lends stay writable, because the library expects the code it calls to fill them: the storage a call allocates for its caller and returns, such as the `GstRtp.RTPBuffer` from `map`, a GStreamer mini object a virtual method borrows, such as a `Gst.Buffer`, and a record a virtual method fills or updates, such as the rectangle of `Gtk.AccessibleText.vfuncGetExtents`, the segment of `GstBase.BaseSrc.vfuncDoSeek` or each message of `Gio.DatagramBased.vfuncReceiveMessages`. A mini object whose library gives it no `ref` method, such as `GstGL.GLMemory` or `GstCodecs.H264Picture`, is read-only even in a virtual method.

## Iterators

An iterator a call returns or fills, such as a `Gtk.TextIter` from `buffer.getIterAtOffset()` or a `Gtk.BitsetIter` from `Gtk.BitsetIter.initFirst()`, keeps the object it came from alive while it is reachable, as a view keeps its parent. A handler connected to a buffer that captures one of the buffer's iterators therefore keeps the buffer alive until you disconnect the handler.

[D-Bus](/guide/dbus) covers calling services and exporting objects, [Application Lifecycle](/guide/application-lifecycle) covers ending work on unmount, termination signals and command-line apps, and [Workers and Helper Processes](/guide/workers) covers moving CPU-bound work off the main thread.
