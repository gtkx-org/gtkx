---
title: "Error Handling"
description: "Match native errors by domain and code, and see how GLib criticals and uncaught exceptions surface."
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

## GLib criticals and warnings

Some native functions report misuse by logging a `CRITICAL` or `WARNING` instead of returning a `GError`. GTKX leaves these messages to GLib, as C and GJS applications do: GLib prints them to standard error, the call returns normally, and the application keeps running. To send them somewhere else, such as a log file, set a writer function with `GLib.logSetWriterFunc`.

GLib's [`G_DEBUG`](https://docs.gtk.org/glib/running.html) environment variable can make criticals or warnings abort the process while you debug them. GLib `ERROR` messages always abort.

## Uncaught exceptions

When GTK runs a signal handler, a draw function or a timer callback on its own, as for a click or a new frame, no JavaScript caller can catch what the function throws. Its exception is an uncaught exception, and so is a render error that no [error boundary](#react-error-boundaries) catches or a promise rejection that nothing handles. Node prints the error and ends the process, which closes the application and loses unsaved work. GJS logs such exceptions and keeps running; GTKX does not, so catch errors inside the callbacks that the application should survive, and show the failure through application state.

When your own code makes native code run such a function, the call throws the function's exception: `adjustment.setValue(5)` throws what a `value-changed` handler throws.

To report crashes, listen for Node's [`uncaughtExceptionMonitor`](https://nodejs.org/api/process.html#event-uncaughtexceptionmonitor), which does not change that exit. <span id="addon-panics"></span>Don't keep the application running from an `uncaughtException` listener: Node advises against it, and native state may be invalid after an error inside GTKX's native addon. Turn on [`sourceMaps`](/reference/@gtkx/config/index/type-aliases/Config#sourcemaps) to make a built app's stack traces point into your source.

## React error boundaries

An error boundary can replace a failed descendant's rendered UI with a fallback. Use it around a recoverable part of the interface, and render the fallback with GTKX elements. React's [error boundary documentation](https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary) describes the component contract.

A boundary also catches an error from applying an element's props or placing its children, such as a value the widget's property refuses. With `future.v3ControlledRestore`, some [controlled props](/guide/controlled-props) are an exception: when one such as `value` or `position` changes to such a value on a widget already on screen, the error is uncaught. A boundary does not catch errors in event handlers or in promises, except an error thrown in a transition from `useTransition`. Catch the others in the signal handler or around the awaited operation, then update application state to show the error.

A boundary also catches a rejected promise that a component reads with `use`. If the application exits anyway, see [Troubleshooting](/guide/troubleshooting#the-app-exits-when-a-promise-read-with-use-rejects).

## Reporting render errors

An error that a boundary catches never becomes an uncaught exception, so `uncaughtExceptionMonitor` does not see it. To report it, pass `onCaughtError` to `createRoot`. `onUncaughtError` receives the render errors that no boundary catches. Both handlers also receive the component stack, which names the component that failed and its parents:

```tsx [src/index.tsx]
import { createRoot } from "@gtkx/react";
import { App } from "./app.js";
import { reportError } from "./report-error.js";

createRoot(undefined, {
    onCaughtError: (error, { componentStack }) => {
        reportError(error, componentStack);
    },
    onUncaughtError: (error, { componentStack }) => {
        reportError(error, componentStack);
        throw error;
    },
}).render(<App />);
```

`onUncaughtError` replaces GTKX's own handling, so throw the error again. Otherwise the app closes its windows and exits as if nothing had failed. The error you throw also reaches `uncaughtExceptionMonitor`, so report it in only one of the two.
