---
title: "Application Lifecycle"
description: "Start the application from the entry point, know when it ends, start it again, end pending work, handle termination signals, and run an application without React."
---

# Application Lifecycle

A GTKX app is a GTK application that React renders: the application element starts it, its windows keep it running, and it ends when they are gone.

## The application element

The entry point renders the app into a root:

```tsx [src/index.tsx]
import { createRoot } from "@gtkx/react";
import { StrictMode } from "react";
import { App } from "./app.js";

createRoot().render(
    <StrictMode>
        <App />
    </StrictMode>,
);
```

`createRoot()` without a container renders at the top level, where the application element goes. The application element is `AdwApplication`, or the element of any other `Gtk.Application` class, such as `GtkApplication`:

```tsx [src/app.tsx]
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { quit } from "@gtkx/react";

export const App = () => (
    <AdwApplication
        onActivate={(application) => application.getActiveWindow()?.present()}
    >
        <AdwApplicationWindow
            title="Notes"
            defaultWidth={600}
            defaultHeight={400}
            onCloseRequest={quit}
        />
    </AdwApplication>
);
```

When it mounts, the application element creates the application, with the application ID from [`gtkx.config.ts`](/guide/configuration-and-codegen#the-config-file), and runs it with the process's command-line arguments. Its children mount once the application activates, so the windows among them become the application's windows, and unmount when it shuts down. [`useApplication()`](/guide/native-state#the-application) returns the application to any component inside.

The application ID makes the app single-instance. A second launch hands its arguments to the running instance and exits, and the running instance receives `activate` again. The `onActivate` handler above presents the window then; without it, the second launch appears to do nothing.

A component outside the application element mounts in every launch, even a second one. Put a component that loads data, such as a provider, inside the element, so that only the running instance loads it.

<span id="command-line-apps"></span><span id="commands-without-a-display"></span>To read the arguments of a launch, declare options or run a command without a window, see [Command-Line Apps](/guide/command-line).

### Work without a window

D-Bus activation and autostart start an app without activating it, so its windows wait until something asks for them. Render the components that have to run in such a launch in `startupChildren`:

```tsx [src/app.tsx]
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { useApplication } from "@gtkx/react";
import { useEffect } from "react";

const BackgroundSync = () => {
    const application = useApplication();

    useEffect(() => {
        application.hold();
        const timer = setInterval(() => console.log("Syncing"), 60_000);

        return () => {
            clearInterval(timer);
            application.release();
        };
    }, [application]);

    return null;
};

export const App = () => (
    <AdwApplication startupChildren={<BackgroundSync />}>
        <AdwApplicationWindow title="Notes" />
    </AdwApplication>
);
```

The hold keeps the app running while it has no window. Each `hold()` needs one `release()`.

### When the app ends

A GTK application runs while it has a window or a [`hold()`](https://docs.gtk.org/gio/method.Application.hold.html), so:

- Closing the last window ends the app. A window without an `onCloseRequest` handler closes when the user closes it.
- `quit()` from `@gtkx/react` ends the app, even while something holds it.
- A first render that shows no window ends the app at once. An app that waits for saved data must render its window first and show a placeholder inside it; see [Restoring state](/guide/navigation-state#restoring-state) for React Navigation's state persistence.

### Starting the app again

Some changes, such as another language, take effect only in a new process. `relaunch()` from `@gtkx/react` quits the app and starts it again:

```tsx
import { GtkButton } from "@gtkx/jsx/gtk";
import { relaunch } from "@gtkx/react";

export const RestartButton = () => (
    <GtkButton label="Restart Now" onClicked={relaunch} />
);
```

The new start waits for the process to end, so [work that is still pending](#ending-work-on-unmount) delays it.

## Ending work on unmount

When the application quits, GTKX unmounts the tree, and the Node process exits once its event loop has no work left. A pending `fetch` or GIO read, a running timer or a [child process](https://nodejs.org/api/child_process.html) keeps the process alive after its window has closed. End such work in the cleanup of the effect that started it: abort requests and native operations through an `AbortSignal`, clear timers and kill child processes. Start timers and child processes in effects rather than at module level:

```tsx
import { useEffect, useState } from "react";

export const useFeed = (url: string, intervalMs: number): string | null => {
    const [body, setBody] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        const refresh = (): void => {
            fetch(url, { signal: controller.signal })
                .then((response) => response.text())
                .then(setBody)
                .catch((error: unknown) => {
                    if (!controller.signal.aborted) console.error(error);
                });
        };

        refresh();
        const timer = setInterval(refresh, intervalMs);

        return () => {
            clearInterval(timer);
            controller.abort();
        };
    }, [url, intervalMs]);

    return body;
};
```

`gtkx dev` prints a warning when pending work keeps the process running after the application quits.

### Cleanups while the app quits

Save state synchronously in a cleanup. A termination signal ends the process as soon as the tree is unmounted, so asynchronous work that a cleanup starts is lost. An [uncaught exception](/guide/error-handling#uncaught-exceptions) ends the process without running the cleanups.

[Advanced Elements](/guide/advanced-elements#when-an-element-unmounts) covers work that goes on until GTK disposes of an unmounted widget, such as the shell in a `VteTerminal`, and what a cleanup can still use while the application shuts down.

## Handling termination signals

GTKX handles `SIGINT`, `SIGTERM` and `SIGHUP`: it quits the application, unmounts the tree, then ends the process with that signal. To do something else first, listen with Node's [`process.on`](https://nodejs.org/api/process.html#signal-events), not `GLibUnix.signalAdd`. A listener you add takes over, so finish your cleanup and call `quit()`:

```tsx
import { quit } from "@gtkx/react";
import { useEffect } from "react";

export const useQuitOnSignals = (save: () => void): void => {
    useEffect(() => {
        const handleSignal = (): void => {
            save();
            quit();
        };

        process.on("SIGINT", handleSignal);
        process.on("SIGTERM", handleSignal);

        return () => {
            process.off("SIGINT", handleSignal);
            process.off("SIGTERM", handleSignal);
        };
    }, [save]);
};
```

## Running without React

In an app that uses the generated bindings without React, construct the application and run it with `runAsync()`, as a GJS app calls `run()`:

```ts [src/index.ts]
import * as Gtk from "@gtkx/gi/gtk";
import process from "node:process";

const application = new Gtk.Application({
    applicationId: "com.example.Notes",
});

application.on("activate", () => {
    const window =
        application.getActiveWindow() ??
        new Gtk.ApplicationWindow({ application, title: "Notes" });
    window.present();
});

process.exitCode = await application.runAsync([
    "notes",
    ...process.argv.slice(2),
]);
```

<span id="keeping-a-helper-process-alive"></span>The documentation of `runAsync` in your editor and in [`gtkx docs`](/guide/cli#gtkx-docs) pages says when a run ends and what a second run does.
