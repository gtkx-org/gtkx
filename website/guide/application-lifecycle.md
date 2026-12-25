---
title: "Application Lifecycle"
description: "Start the application from the entry point, know when it ends, start it again, end pending work, handle termination signals and the command line, and run an application without React."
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
    <AdwApplication>
        <AdwApplicationWindow
            title="Notes"
            defaultWidth={600}
            defaultHeight={400}
            onCloseRequest={quit}
        />
    </AdwApplication>
);
```

When it mounts, the application element creates the application and runs it with the process's command-line arguments. Its `applicationId` defaults to the one in [`gtkx.config.ts`](/guide/configuration-and-codegen#the-config-file), including a `$development` override under `gtkx dev`. The elements in its `actions` and `startupChildren` props mount when the application starts. Its children mount once the application activates, so the windows among them become the application's windows. All of them unmount when it shuts down. [`useApplication()`](/guide/native-state#the-application) returns the application to any component inside. When the run ends with a nonzero status, GTKX sets it as the process's exit code.

The application ID makes the app single-instance. A second launch hands its arguments to the running instance and exits without starting, so it mounts neither the children nor the elements in `actions` and `startupChildren`. The running instance receives `activate` again. Present its window there, or the second launch appears to do nothing:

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

Components outside the application element mount in every launch, even a second one or one with `--help`, and run their effects there. A second launch then ends only once the work they started has ended. Put a component that loads data, such as a provider, inside the element, so that only the running instance loads it:

```tsx [src/app.tsx]
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { quit } from "@gtkx/react";
import { NotesProvider } from "./notes-provider.js";

export const App = () => (
    <AdwApplication>
        <NotesProvider>
            <AdwApplicationWindow title="Notes" onCloseRequest={quit} />
        </NotesProvider>
    </AdwApplication>
);
```

### Work without a window

D-Bus activation and autostart launch an app with `--gapplication-service`, which starts it without activating it, so its windows wait until something asks for them. Render the components that have to run in such a launch in `startupChildren`:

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

The hold keeps the service running. Without one, a service that shows no window ends after about ten seconds.

### When the app ends

A GTK application runs while it has a window or a [`hold()`](https://docs.gtk.org/gio/method.Application.hold.html). GTKX holds the application until its first activated render commits, then releases it, so:

- Closing the last window ends the app. A window without an `onCloseRequest` handler closes when the user closes it. Under [`future.v3ControlledRestore`](/guide/controlled-props#windows-popovers-and-menus), a window rendered with `visible` stays open instead, and hiding it with `visible={false}` keeps the app running.
- `quit()` from `@gtkx/react` unmounts every root and quits each application it unmounts, even one that holds itself.
- A first render that shows no window ends the app at once, and `gtkx dev` reports `Application quit`. An app that waits for saved data before rendering anything quits before the data arrives. Render the window first and show a placeholder inside it; see [Restoring state](/guide/navigation#restoring-state) for React Navigation's state persistence.
- `root.unmount()` and `root.render(null)` remove the windows. The application then ends unless something holds it, and other roots stay mounted.

To keep a windowless app running for background work, call `hold()` on the application and `release()` when the work finishes. Each `hold()` needs one `release()`; an extra `release()` throws a `RangeError`.

### Starting the app again

Some changes, such as another language, take effect only in a new process. `relaunch()` from `@gtkx/react` quits the app as `quit()` does and starts it again:

```tsx
import { GtkButton } from "@gtkx/jsx/gtk";
import { relaunch } from "@gtkx/react";

export const RestartButton = () => (
    <GtkButton label="Restart Now" onClicked={relaunch} />
);
```

It works in the built app, in every package that `gtkx deploy` builds and under `gtkx dev`. The new start waits for the process to end, so [work that is still pending](#ending-work-on-unmount) delays it.

## Ending work on unmount

When the application quits, GTKX unmounts the tree, and the Node process exits once its event loop has no work left. The application element's children unmount while the application shuts down. Once its run has ended, GTKX unmounts every root, as `quit()` does, so the components above the application element and those of other roots run their effect cleanups too. A pending `fetch`, a pending GTKX promise such as a GIO read, a running timer or a [child process](https://nodejs.org/api/child_process.html) keeps the process alive after its window has closed. Abort requests and native operations through an `AbortSignal`, clear timers and kill child processes in the cleanup of the effect that started them, and start timers and child processes in effects rather than at module level:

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

`gtkx dev` waits a few seconds after the application quits. If the process is still running then, it prints a warning naming the kinds of pending work, such as `Timeout` for a timer, `TCPSocketWrap` for an open connection or `ProcessWrap` for a child process, and stops. Run the built bundle to see the same work keep a production process alive.

Unmounting a widget takes it out of its parent, but GTK disposes of the widget only once JavaScript collects its object, a few seconds later. Work that a widget ends when it is disposed keeps running until then, such as the shell that a `VteTerminal` started or the key capture of a `GtkSearchEntry`, so end that work in the cleanup of the effect or ref that started it. An object that should go on working after the unmount, such as a file monitor or a media pipeline, needs [a reference that outlives the component](/guide/native-state#connecting-a-signal).

### Cleanups while the app quits

Cleanups inside the application element run while the application is still registered: it is still the default application and its D-Bus connection is open, but its windows have already left it. Cleanups above the application element run after its run has ended, when the application is no longer registered and its windows are destroyed. Settings, files and synchronous D-Bus calls work in both.

Save state synchronously in a cleanup. Asynchronous work that a cleanup starts finishes before the process exits when the app quits by itself, but a termination signal ends the process as soon as the tree is unmounted. A cleanup that throws does not stop the others, and its error reaches the root's `onUncaughtError`. An [uncaught exception](/guide/error-handling#uncaught-exceptions) ends the process without running the remaining cleanups.

## Handling termination signals

Listen for `SIGINT` and `SIGTERM` with Node's [`process.on`](https://nodejs.org/api/process.html#signal-events), not `GLibUnix.signalAdd`. GTKX quits the application on `SIGINT`, `SIGTERM` and `SIGHUP` while no other listener handles the signal, unmounts the tree, then ends the process with that signal. Listeners that the `signal-exit` package adds, as `execa` does through it, do not count: their callbacks run once the tree is unmounted. A listener you add takes over, so finish your cleanup and call `quit()`:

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

Removing the last `GLibUnix.signalAdd` source for a signal, for example on unmount, resets the signal to its default action, which silently disables GTKX's exit handling and every `process.on` listener.

## Command-line apps

With `Gio.ApplicationFlags.HANDLES_COMMAND_LINE`, every launch's arguments reach the primary instance through the [`command-line`](https://docs.gtk.org/gio/signal.Application.command-line.html) signal instead of `activate`, including the first launch. GTKX renders the application's children once the application is activated or opened, so the handler must call `application.activate()` to show the window.

A second launch waits for the primary instance's reply. GLib sends it when the `Gio.ApplicationCommandLine` is finalized or its [`done()`](https://docs.gtk.org/gio/method.ApplicationCommandLine.done.html) method is called. GTKX finalizes it only after JavaScript garbage-collects the wrapper, so without `done()` the second launch waits for several seconds. Set the exit status before calling `done()`, because `done()` freezes it before GLib applies the handler's return value:

```tsx
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { quit } from "@gtkx/react";

const handleCommandLine = (
    commandLine: Gio.ApplicationCommandLine,
    application: Gio.Application,
): number => {
    application.activate();
    commandLine.setExitStatus(0);
    commandLine.done();
    return 0;
};

export const App = () => (
    <AdwApplication
        flags={Gio.ApplicationFlags.HANDLES_COMMAND_LINE}
        onCommandLine={handleCommandLine}
    >
        <AdwApplicationWindow title="Tasks" onCloseRequest={quit} />
    </AdwApplication>
);
```

A handler that answers after asynchronous work must also hold the application until that work completes. Nothing else holds it before it activates, so without the hold a first launch ends before it opens a window:

```ts
import type * as Gio from "@gtkx/gi/gio";
import { loadNotes } from "./notes.js";

const answer = async (
    commandLine: Gio.ApplicationCommandLine,
    application: Gio.Application,
): Promise<void> => {
    application.hold();

    try {
        await loadNotes();
        application.activate();
    } catch (error) {
        console.error(error);
        commandLine.setExitStatus(1);
    } finally {
        commandLine.done();
        application.release();
    }
};

export const handleCommandLine = (
    commandLine: Gio.ApplicationCommandLine,
    application: Gio.Application,
): number => {
    void answer(commandLine, application);
    return 0;
};
```

The exit status set here reaches a second launch. A first launch exits with the value that the handler returned.

The `mainOptions` prop declares the options the application accepts. GLib parses them in the launching process and lists them in `--help`. The `onHandleLocalOptions` handler reads them there, before the launch reaches the primary instance, and returns `-1` to continue the launch or an exit status to end it. With `HANDLES_COMMAND_LINE`, the `command-line` handler reads them from `commandLine.getOptionsDict()`. The list can't change once the application has started, and a render with a different list throws, so define it outside the component. The `optionContextParameterString`, `optionContextSummary` and `optionContextDescription` props set the rest of the `--help` text:

```tsx [src/app.tsx]
import * as GLib from "@gtkx/gi/glib";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { type MainOption, quit } from "@gtkx/react";

const mainOptions: MainOption[] = [
    {
        longName: "list",
        shortName: "l",
        description: "Print the task list and exit",
    },
];

const handleLocalOptions = (options: GLib.VariantDict): number => {
    if (!options.contains("list")) return -1;
    console.log("No tasks");
    return 0;
};

export const App = () => (
    <AdwApplication
        mainOptions={mainOptions}
        optionContextSummary="Keep a list of tasks."
        onHandleLocalOptions={handleLocalOptions}
    >
        <AdwApplicationWindow title="Tasks" onCloseRequest={quit} />
    </AdwApplication>
);
```

`gtkx dev` passes the application's arguments after `--`, as [Application arguments](/guide/cli#application-arguments) describes, and even `--help` needs a display; see [No display connection](/guide/troubleshooting#no-display-connection).

### Commands without a display

Importing `@gtkx/gi/gtk` opens the display, and so does importing any module that imports it, `@gtkx/react` included. Without a display, GTK prints `Failed to open display` and ends the process while its modules load. For a command that must run without a display, such as in a cron job, an SSH session or CI, check `process.argv` in the entry module and load the command or the app with a dynamic `import()`:

```ts [src/index.tsx]
if (process.argv.includes("--list")) {
    await import("./list-tasks.js");
} else {
    await import("./main.js");
}
```

Move the [entry point's](#the-application-element) `createRoot().render()` call to `src/main.tsx`. `src/list-tasks.ts` must import nothing that reaches GTK, though it can use `@gtkx/gi/glib` and `@gtkx/gi/gio`, and [read and write settings](/guide/settings#settings-outside-components) through `@gtkx/react/settings`.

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

<span id="keeping-a-helper-process-alive"></span>The `runAsync` documentation in the generated bindings, shown by your editor and in [`gtkx docs`](/guide/cli#gtkx-docs) pages, states when a run ends, how windows, holds and `quit()` affect it, and what a second run does.
