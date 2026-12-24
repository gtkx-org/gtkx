---
title: "Error Handling"
description: "Match native errors by domain and code, and see how GLib criticals, uncaught exceptions and addon panics surface."
---

# Error Handling

GTKX turns a native `GError` into a thrown `GLib.Error`, which extends JavaScript's `Error`. Generated signatures omit the error output parameter. Promisified methods reject with the same errors; see [Async operations](/guide/calling-native-apis#async-operations).

## Matching errors by domain and code

Generated error domains support `instanceof`. The check matches the domain; compare `code` with a member of that same domain to handle a particular failure:

```ts
import * as GLib from "@gtkx/gi/glib";

const parseKeyFile = (contents: string) => {
    const keyFile = GLib.KeyFile.new();

    try {
        keyFile.loadFromData(
            contents,
            Buffer.byteLength(contents),
            GLib.KeyFileFlags.NONE,
        );
        return keyFile;
    } catch (error) {
        if (
            error instanceof GLib.KeyFileError &&
            error.code === GLib.KeyFileError.PARSE
        )
            return null;
        throw error;
    }
};
```

Checking a domain narrows the value to an error with `domain` and `code`. Check `error instanceof GLib.Error` when you need its native methods, such as `matches` or `copy`. Editor completion lists a domain's codes from the generated bindings, and the library's documentation, such as GLib's [`GKeyFileError`](https://docs.gtk.org/glib/error.KeyFileError.html), says when each one occurs.

To report a failure to native code, create an error as in GJS. Throw it from a virtual function that reports errors through `GError` (see [Reporting a vfunc error](/guide/subclassing-advanced#reporting-a-vfunc-error)), or pass it to a function such as `Gio.Task.returnError()`:

```ts
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";

const reportMissingNote = (callback: Gio.AsyncReadyCallback) => {
    const task = Gio.Task.new(null, null, callback);
    task.returnError(
        new GLib.Error(
            Gio.IOErrorEnum,
            Gio.IOErrorEnum.NOT_FOUND,
            "No such note",
        ),
    );
};
```

## Values of the wrong type

A value that a binding cannot convert throws before it reaches the library: a `TypeError` for a value of the wrong type or class, such as a `Gio.Menu` passed where a widget is expected, and a `RangeError` for a number its type cannot hold, such as a fraction for an integer, or for an array of the wrong length, such as two numbers for a fixed-size array of four. Arguments, signal arguments, property writes and record fields follow the same rule, and so does a record of another type, such as a `Graphene.Point` passed where a `Gdk.Rectangle` is expected. A callback or virtual function that returns or fills in a value of the wrong type or length throws a `TypeError` or `RangeError` that names it, and the library receives no value from it, as when the callback throws an error of its own.

Two kinds of value are left to the TypeScript types and are not checked at run time: a value that is not an array or a map where an array, a list or a hash table is expected, and a value that is not a function where a callback or signal handler is expected. Such a value fails later with whatever error it meets, or converts to an empty container.

## GLib criticals and warnings

Some native functions report misuse by logging a `CRITICAL` or `WARNING` instead of returning a `GError`. GTKX leaves these messages to GLib, as C and GJS applications do: GLib prints them to standard error, the binding call returns normally, and the application keeps running. To send them somewhere else, such as a log file, set a writer function with `GLib.logSetWriterFunc`, as in GJS.

Constructors are one exception. A constructor whose type promises an instance throws an `Error` when its C function returns `NULL`, as `GLib.Variant.newObjectPath` does after a critical for a string that is not an object path. A constructor whose type includes `null` returns `null`.

Property writes are the other. A value that GObject would refuse for a property with a critical, such as an enum value its type does not declare or a number outside the property's range, throws a `RangeError` instead, and the property keeps its value. An assignment to a property that has a setter method, such as `widget.opacity = 5`, calls that method and gets its behavior: `setOpacity` clamps the value to 1.

GLib's [`G_DEBUG`](https://docs.gtk.org/glib/running.html) environment variable can make criticals or warnings abort the process while you debug them. GLib `ERROR` messages always abort.

## Uncaught exceptions

A function that native code calls, such as a signal handler, a draw function or a `GLib.timeoutAdd` callback, has no JavaScript caller to catch what it throws, so its exception becomes an uncaught exception. So does a render error no [error boundary](#react-error-boundaries) catches, and a promise rejection nothing handles. Node prints the error with its stack and ends the process with exit status 1, which closes the application and loses unsaved work. GJS logs such exceptions and keeps running; GTKX does not, so catch errors inside callbacks the application should survive, and show the failure through application state. A callback that reports errors through `GError`, such as some virtual functions, is different: GTKX hands the thrown error to its native caller.

Use Node's [`uncaughtExceptionMonitor`](https://nodejs.org/api/process.html#event-uncaughtexceptionmonitor) to report crashes without changing that exit. An application that registers its own `uncaughtException` listener replaces the exit and keeps running, as any Node program does, although Node advises against resuming normal work after an uncaught exception. A built app's stack traces point into its minified bundle unless you turn on [`sourceMaps`](/reference/@gtkx/config/index/type-aliases/Config#sourcemaps).

`gtkx dev` behaves like the built application, ends it and starts it again on the next save, also when the application's own `uncaughtException` listener exits the process, while `gtkx storybook` prints the error and keeps the explorer open.

## Addon panics

A panic in the GTKX native addon while it handles a binding call throws an ordinary `Error` from that call, with no native domain or code. A panic while native code calls back into JavaScript, or on another thread, is an [uncaught exception](#uncaught-exceptions), and native state may already be invalid, so do not resume normal application work after it.

## React error boundaries

An error boundary can replace a failed descendant's rendered UI with a fallback. Use it around a recoverable part of the interface, and render the fallback with GTKX elements. React's [error boundary documentation](https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary) describes the component contract.

A boundary also catches an error from applying an element's props or placing its children while React commits it, such as a value the widget's property refuses. GTKX applies a few props, such as accessibility props, once the whole commit is in place; when one of those writes fails for an element that was already on screen, no boundary can catch it, and the root's `onUncaughtError` receives an error that names the element and the prop, with the original error as its `cause`.

Boundaries do not catch ordinary event-handler failures or arbitrary rejected promises. Catch those failures in the signal handler or around the awaited operation, then update application state to show an error.

A boundary does catch a rejected promise that a component reads with `use`. Node ends the process when a rejected promise has no handler by the time its rejection is checked, which can come before React renders the boundary and reads the promise, so a store that keeps a rejected promise for `use` must attach an empty handler before it stores the promise. The rejection still reaches `use`.
