---
title: "Error Handling"
description: "Match native errors by domain and code, and see how wrong values, GLib criticals and uncaught exceptions surface."
---

# Error Handling

GTKX turns a native `GError` into a thrown `GLib.Error`, which extends JavaScript's `Error`. A method that returns a promise rejects with the same error; see [Async operations](/guide/calling-native-apis#async-operations).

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

The library's documentation, such as GLib's [`GKeyFileError`](https://docs.gtk.org/glib/error.KeyFileError.html), says when each code occurs. To report an error from a class of your own, see [Reporting a vfunc error](/guide/subclassing#reporting-a-vfunc-error).

## Values of the wrong type

A value that a binding cannot convert throws before it reaches the library: a `TypeError` for a value of the wrong type or class, such as a `Gio.Menu` passed where a widget is expected, and a `RangeError` for a number that [its type cannot hold](/guide/calling-native-apis#passing-integers). A number outside a property's own range does not always throw, because an assignment calls the property's setter method when it has one: `widget.opacity = 5` sets 1.

## GLib criticals and warnings

Some native functions report misuse by logging a `CRITICAL` or `WARNING` instead of returning a `GError`. GTKX leaves these messages to GLib, as C and GJS applications do: GLib prints them to standard error, the call returns normally, and the application keeps running. To send them somewhere else, such as a log file, set a writer function with `GLib.logSetWriterFunc`.

GLib's [`G_DEBUG`](https://docs.gtk.org/glib/running.html) environment variable can make criticals or warnings abort the process while you debug them. GLib `ERROR` messages always abort.

## Uncaught exceptions

A function that native code calls, such as a signal handler, a draw function or a timer callback, has no JavaScript caller to catch what it throws. Its exception is an uncaught exception, and so is a render error that no [error boundary](#react-error-boundaries) catches or a promise rejection that nothing handles. Node prints the error and ends the process, which closes the application and loses unsaved work. GJS logs such exceptions and keeps running; GTKX does not, so catch errors inside the callbacks that the application should survive, and show the failure through application state.

To report crashes, listen for Node's [`uncaughtExceptionMonitor`](https://nodejs.org/api/process.html#event-uncaughtexceptionmonitor), which does not change that exit. <span id="addon-panics"></span>Don't keep the application running from an `uncaughtException` listener: Node advises against it, and native state may be invalid after an error inside GTKX's native addon. Turn on [`sourceMaps`](/reference/@gtkx/config/index/type-aliases/Config#sourcemaps) to make a built app's stack traces point into your source.

`gtkx dev` starts the application again on the next save after such an exit, and `gtkx storybook` keeps the explorer open.

## React error boundaries

An error boundary can replace a failed descendant's rendered UI with a fallback. Use it around a recoverable part of the interface, and render the fallback with GTKX elements. React's [error boundary documentation](https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary) describes the component contract.

A boundary also catches an error from applying an element's props or placing its children, such as a value the widget's property refuses. It does not catch errors in event handlers or in promises. Catch those in the signal handler or around the awaited operation, then update application state to show the error.

The exception is a rejected promise that a component reads with `use`, which a boundary does catch. If the application exits anyway, see [Troubleshooting](/guide/troubleshooting#the-app-exits-when-a-promise-read-with-use-rejects).
