---
title: "Command-Line Apps"
description: "Read arguments, declare options, and run commands without a window or a display."
---

# Command-Line Apps

An app can read the arguments of a launch, declare options, and run commands that open no window. Read [Application Lifecycle](/guide/application-lifecycle#the-application-element) first: it explains the application element and how a second launch reaches the running instance.

During development, pass the application's arguments [after `--`](/guide/cli#application-arguments), as in `pnpm dev -- --list`.

## Reading arguments

With `Gio.ApplicationFlags.HANDLES_COMMAND_LINE`, the arguments of every launch, including the first, reach the running instance through the [`command-line`](https://docs.gtk.org/gio/signal.Application.command-line.html) signal instead of `activate`. Nothing activates the application by itself then, so the handler must call `application.activate()` to show the window. This app adds a task for each argument, as in `tasks "Buy milk" "Call Ada"`:

```tsx
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { quit } from "@gtkx/react";
import { useState } from "react";

export const App = () => {
    const [tasks, setTasks] = useState<string[]>([]);

    const handleCommandLine = (
        commandLine: Gio.ApplicationCommandLine,
        application: Gio.Application,
    ): number => {
        const [, ...titles] = commandLine.getArguments();
        setTasks((current) => [...current, ...titles]);
        application.activate();
        commandLine.setExitStatus(0);
        commandLine.done();
        return 0;
    };

    return (
        <AdwApplication
            flags={Gio.ApplicationFlags.HANDLES_COMMAND_LINE}
            onCommandLine={handleCommandLine}
        >
            <AdwApplicationWindow title="Tasks" onCloseRequest={quit}>
                <GtkLabel label={tasks.join("\n")} />
            </AdwApplicationWindow>
        </AdwApplication>
    );
};
```

`getArguments()` returns the program's name first, then the arguments without the [options that you declare](#declaring-options). When an argument is a path, open it with `commandLine.createFileForArg(path)`, which resolves it against the directory of the launch that passed it.

A second launch waits until the handler calls [`done()`](https://docs.gtk.org/gio/method.ApplicationCommandLine.done.html).

A handler that answers after asynchronous work must also hold the application until that work completes. Without the hold, a first launch ends before it opens a window:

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

The exit status set here reaches only a second launch, because `done()` runs after the handler has returned. A first launch exits with the returned value.

## Declaring options

The `mainOptions` prop declares the options that the application accepts. GLib parses them in the launching process and lists them in `--help`. The `onHandleLocalOptions` handler reads them there, before the launch reaches the running instance. It returns `-1` to continue the launch, or an exit status to end it:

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

With `HANDLES_COMMAND_LINE`, the `command-line` handler reads the same options from `commandLine.getOptionsDict()`.

## Commands without a display

A command that must run without a display, such as in a cron job, an SSH session or CI, must not import GTK, which [opens the display](/guide/troubleshooting#no-display-connection) while its module loads. Check `process.argv` in the entry module, and load the command or the app with a dynamic `import()`:

```ts [src/index.tsx]
if (process.argv.includes("--list")) {
    await import("./list-tasks.js");
} else {
    await import("./main.js");
}
```

Move the [entry point's](/guide/application-lifecycle#the-application-element) `createRoot().render()` call to `src/main.tsx`. `src/list-tasks.ts` must not import `@gtkx/react` or anything else that reaches GTK. It can use `@gtkx/gi/glib` and `@gtkx/gi/gio`, and [read and write settings](/guide/settings#settings-outside-components) through `@gtkx/react/settings`.

`gtkx dev` needs a display itself, so try such a command in the built app, as in `npm run build` and then `node dist/bundle.mjs --list`.
