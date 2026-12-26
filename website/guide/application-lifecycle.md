---
title: "Application Lifecycle"
description: "Start the application, open files, start at login, send notifications, end pending work, and handle termination signals."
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

[`createRoot()`](/reference/@gtkx/react/index/functions/createRoot) without a container renders at the top level, where the application element goes. The application element is `AdwApplication`, or the element of any other `Gtk.Application` class, such as `GtkApplication`:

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

The application ID makes the app single-instance. A second launch activates the running instance and exits: the running instance receives `activate` again. The `onActivate` handler above presents the window then; without it, the second launch appears to do nothing.

A component outside the application element mounts in every launch, even a second one. Put a component that loads data, such as a provider, inside the element, so that only the running instance loads it.

<span id="command-line-apps"></span><span id="commands-without-a-display"></span>To read the arguments of a launch, declare options or run a command without a window, see [Command-Line Apps](/guide/command-line).

<span id="running-without-react"></span><span id="keeping-a-helper-process-alive"></span>An app that uses the generated bindings without React has no application element. It constructs the application and awaits its `runAsync()`, whose documentation in your editor has an example.

### When the app ends

A GTK application runs while it has a window or a [`hold()`](https://docs.gtk.org/gio/method.Application.hold.html), so:

- Closing the last window ends the app. A window without an `onCloseRequest` handler closes when the user closes it.
- [`quit()`](/reference/@gtkx/react/index/functions/quit) from `@gtkx/react` ends the app, even while something holds it.
- A first render without a window ends the app at once. An app that waits for saved data must render its window first and show a placeholder inside it; see [Restoring state](/guide/navigation-state#restoring-state) for React Navigation's state persistence.

<span id="work-without-a-window"></span>D-Bus activation starts an app without opening its windows, and so does an autostart entry whose `Exec` line passes `--gapplication-service`. An app that has work to do in such a launch renders it in the `startupChildren` of its application element, and holds the application while the work lasts. Such an app can outlive its window and has to render it again in `onActivate`, as the example in [When D-Bus starts the app](/guide/dbus#when-d-bus-starts-the-app) does.

<span id="starting-the-app-again"></span>To apply a change that needs a new process, such as another language, call [`relaunch()`](/reference/@gtkx/react/index/functions/relaunch). It quits the app and starts it again.

## Opening files from the file manager

List the types of the files that your app opens in [`deploy.fileAssociations`](/reference/@gtkx/config/index/type-aliases/DeployOptions#fileassociations), so that the file manager offers the installed app for them:

```ts [gtkx.config.ts]
export default defineConfig({
    applicationId: "com.example.Notes",
    deploy: {
        fileAssociations: [{ extension: "md", mimeType: "text/markdown" }],
    },
});
```

Set `Gio.ApplicationFlags.HANDLES_OPEN` on the application element, which then receives the files in `onOpen`:

```tsx [src/app.tsx]
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { quit } from "@gtkx/react";
import { useState } from "react";

export const App = () => {
    const [file, setFile] = useState<Gio.File>();

    return (
        <AdwApplication
            flags={Gio.ApplicationFlags.HANDLES_OPEN}
            onActivate={(application) =>
                application.getActiveWindow()?.present()
            }
            onOpen={([opened], _hint, application) => {
                setFile(opened);
                application.getActiveWindow()?.present();
            }}
        >
            <AdwApplicationWindow title="Notes" onCloseRequest={quit}>
                <GtkLabel label={file?.getPath() ?? "No note is open"} />
            </AdwApplicationWindow>
        </AdwApplication>
    );
};
```

Without the [`v3SignalHandlerArguments`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3signalhandlerarguments) future flag, which a new project turns on, `onOpen` receives the number of files before the hint.

A launch with files calls `onOpen` instead of `onActivate`. When the app already runs, its running instance receives the files. During development, pass a file as an [application argument](/guide/cli#application-arguments). To open links of your own scheme, see [Opening links](/guide/navigation-state#opening-links).

## Starting at login

An app asks the desktop to start it at login through the [Background portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Background.html). Install the development package of [libportal](https://libportal.org/), add `Xdp-1.0` to `libraries` in `gtkx.config.ts`, and send the request, for example from a switch in the preferences:

```ts [src/start-at-login.ts]
import * as Xdp from "@gtkx/gi/xdp";

export const setStartAtLogin = (enabled: boolean) =>
    Xdp.Portal.new().requestBackground(
        null,
        "Tasks reminds you of what is due.",
        ["tasks", "--gapplication-service"],
        enabled ? Xdp.BackgroundFlags.AUTOSTART : Xdp.BackgroundFlags.NONE,
    );
```

`tasks` is the app's [`binaryName`](/reference/@gtkx/config/index/type-aliases/DeployOptions#binaryname). With `--gapplication-service`, the app starts [without its windows](#work-without-a-window); leave the argument out to open them at login.

The promise rejects when the user refuses. The portal identifies an app by its installed desktop entry, so it also refuses an app that is not installed, such as one that you run with `gtkx dev`. Install a package to try it.

## Sending a notification

Send a [`Gio.Notification`](https://docs.gtk.org/gio/class.Notification.html) through the application. Its buttons run actions of the application, so they work without a window. This one completes the task that it reminds of, with [`ParameterAction`](/guide/actions#parameters-and-state) from `@gtkx/components`:

```tsx [src/app.tsx]
import { ParameterAction } from "@gtkx/components";
import * as Gio from "@gtkx/gi/gio";
import { Variant } from "@gtkx/gi/glib";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GtkButton } from "@gtkx/jsx/gtk";
import { quit, useApplication } from "@gtkx/react";
import { useState } from "react";

type Task = { id: string; title: string };

const RemindButton = ({ task }: { task: Task }) => {
    const application = useApplication();

    const remind = () => {
        const notification = Gio.Notification.new(task.title);
        notification.addButtonWithTarget(
            "Mark as Done",
            "app.complete",
            new Variant("s", task.id),
        );
        application.sendNotification(task.id, notification);
    };

    return <GtkButton label={`Remind me: ${task.title}`} onClicked={remind} />;
};

export const App = () => {
    const [task, setTask] = useState<Task | null>({
        id: "milk",
        title: "Buy milk",
    });

    const complete = (id: string) => {
        if (task?.id === id) setTask(null);
    };

    return (
        <AdwApplication
            actions={
                <ParameterAction
                    name="complete"
                    parameterType="s"
                    onActivate={complete}
                />
            }
        >
            <AdwApplicationWindow title="Tasks" onCloseRequest={quit}>
                {task && <RemindButton task={task} />}
            </AdwApplicationWindow>
        </AdwApplication>
    );
};
```

[GNOME](https://developer.gnome.org/documentation/tutorials/notifications.html) shows the notifications of installed apps only, so install a package to see one, or check it in a [test](/guide/advanced-testing#notifications). For a button to start the app after it has quit, turn on [`deploy.isDbusActivatable`](/reference/@gtkx/config/index/type-aliases/DeployOptions#isdbusactivatable).

## Ending work on unmount

When the application quits, GTKX unmounts the tree, and the Node process exits once its event loop has no work left. A pending `fetch` or GIO read, a running timer, a [worker](/guide/workers) or a [child process](https://nodejs.org/api/child_process.html) keeps the process alive after its window has closed. End such work in the cleanup of the effect that started it: abort requests and native operations through an `AbortSignal`, clear timers, terminate workers and kill child processes. Start timers, workers and child processes in effects rather than at module level:

```tsx
import { useEffect, useState } from "react";

export const useFeed = (url: string, intervalMs: number): string | null => {
    const [body, setBody] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        let timer: NodeJS.Timeout | undefined;
        const refresh = (): void => {
            fetch(url, { signal: controller.signal })
                .then((response) => response.text())
                .then(setBody)
                .catch((error: unknown) => {
                    if (!controller.signal.aborted) console.error(error);
                })
                .finally(() => {
                    if (!controller.signal.aborted) {
                        timer = setTimeout(refresh, intervalMs);
                    }
                });
        };

        refresh();

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [url, intervalMs]);

    return body;
};
```

### Cleanups while the app quits

Save state synchronously in a cleanup. A termination signal ends the process as soon as the tree is unmounted, so asynchronous work that a cleanup starts is lost. An [uncaught exception](/guide/error-handling#uncaught-exceptions) ends the process without running the cleanups.

[Advanced Elements](/guide/advanced-elements#when-an-element-unmounts) covers work that goes on until GTK disposes of an unmounted widget, such as the shell in a `VteTerminal`, and what a cleanup can still use while the application shuts down.

## Handling termination signals

GTKX handles `SIGINT`, `SIGTERM` and `SIGHUP`: it quits the application, unmounts the tree, then ends the process with that signal. For work that must finish before the application quits, such as an upload, listen with Node's [`process.on`](https://nodejs.org/api/process.html#signal-events) instead. Your listener takes over, so call `quit()` from it when the work is done. The process then also waits for asynchronous work that the cleanups start.
