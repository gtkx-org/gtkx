---
title: "Native State"
description: "Follow GObject properties, signals and list models from components, bind properties together, run code every frame or after layout, reach the application, and connect TanStack Query."
---

# Native State

Some state lives in native objects rather than in React: the dark style in `Adw.StyleManager`, the clipboard's contents, the user's preferences in [GSettings](/guide/settings). Props cover the objects JSX renders; these hooks cover everything else and the objects you hold through a ref.

## Following a property

`useProperty(object, name)` returns a GObject property's current value and re-renders when it changes. Property names are camelCase, as in props:

```tsx [src/components/theme-icon.tsx]
import * as Adw from "@gtkx/gi/adw";
import { GtkImage } from "@gtkx/jsx/gtk";
import { useProperty } from "@gtkx/react";

export const ThemeIcon = () => {
    const dark = useProperty(Adw.StyleManager.getDefault(), "dark");

    return (
        <GtkImage
            iconName={
                dark ? "weather-clear-night-symbolic" : "weather-clear-symbolic"
            }
        />
    );
};
```

To style by the color scheme, prefer the media queries in [CSS](/guide/css#follow-appearance-preferences); follow the property when the component's output changes.

The hook also follows the D-Bus properties of a [proxy](/guide/dbus#consuming-a-service), under the names that the interface gives them.

Read a native value through the hook rather than with a getter such as `adjustment.getValue()` during render. GTKX compiles components with the React Compiler [by default](/reference/@gtkx/config/index/type-aliases/Config#reactcompiler), which keeps what a component computes from a prop until the prop changes. A native object stays the same object when its values change, so the component keeps showing the first value it read.

React commits the new value after the frame in which the property changed. A drawing that follows a scroll position therefore trails the content by a frame. To draw both in the same frame, commit in a handler that runs after the hook's own, with [`flushSync`](/reference/@gtkx/react/index/functions/flushSync):

```tsx
const position = useProperty(adjustment, "value");
useSignal(adjustment, "notify::value", () => flushSync(() => undefined), {
    isAfter: true,
});
```

### Objects that JSX creates

For an instance created by JSX, use a state setter as its callback ref and pass the state to the hook:

```tsx
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";
import { useProperty } from "@gtkx/react";
import { useState } from "react";

export const EntryLength = () => {
    const [entry, setEntry] = useState<Gtk.Entry | null>(null);
    const length = useProperty(entry, "textLength");

    return (
        <>
            <GtkEntry ref={setEntry} />
            <GtkLabel label={`${length ?? 0} characters`} />
        </>
    );
};
```

## Following a list model

`useListModelItems(model, itemClass)` returns the items of a `Gio.ListModel` as an array and re-renders when the model changes. The class checks the items and gives them their type. The hook follows the list, not the properties of its items, so give each item a component that follows them:

<<< @/figures/guide/native-state-monitor-list.tsx [src/components/monitor-list.tsx]

GDK can add a monitor to the model before it knows the monitor's connector and description, so the row reads the description through `useProperty`, and the connector cannot be its `key`. The position can, because the row keeps no state. When an item's component keeps state or opens a window, use an ID that the item has from the start, or one that your app keeps for it in a `WeakMap`.

Outside a component, every `Gio.ListModel` is iterable: `[...model]` and `for…of` read its items once. The hook copies the whole model on every change, so render a large model through a list view, as [Native models](/guide/components#native-models) shows.

### One property of every item

A hook cannot run in a loop, so a component that sorts, sums or compares a property across a list cannot call `useProperty` for each item. Subscribe to all the objects with React's [`useSyncExternalStore`](https://react.dev/reference/react/useSyncExternalStore) and compute the result in its snapshot:

<<< @/figures/guide/native-state-refresh-rate.ts [src/hooks/use-highest-refresh-rate.ts]

React renders the component again when the snapshot is no longer the same value, so return a number or a string, not a new array. To sort by the property, join the values into one string and split it while rendering.

## Binding properties

`bindProperty` keeps a property of one object in step with a property of another. `bindPropertyFull` and `BindingGroup.bindFull` also convert the value on the way, as in GJS.

```ts
import * as GObject from "@gtkx/gi/gobject";

scale.bindPropertyFull(
    "tag",
    label,
    "label",
    GObject.BindingFlags.SYNC_CREATE | GObject.BindingFlags.BIDIRECTIONAL,
    (_binding, tag) => [true, `#${tag}`],
    (_binding, text) =>
        text.startsWith("#") ? [true, text.slice(1)] : [false, null],
);
```

## Connecting a signal

`useSignal(object, signal, handler)` connects a handler for the component's lifetime and reconnects when the object changes. Each emission runs the handler from the latest render, so it can read props and state without reconnecting. `isImmediate: true` also runs it once, with no arguments, when it connects, which reads the initial state:

```tsx [src/components/paste-button.tsx]
import * as Gdk from "@gtkx/gi/gdk";
import { GtkButton } from "@gtkx/jsx/gtk";
import { useSignal } from "@gtkx/react";
import { useState } from "react";

export const PasteButton = ({ onPaste }: { onPaste: () => void }) => {
    const clipboard = Gdk.Display.getDefault()?.getClipboard() ?? null;
    const [hasText, setHasText] = useState(false);

    useSignal(
        clipboard,
        "changed",
        () =>
            setHasText(
                clipboard?.getFormats().containMimeType("text/plain") ?? false,
            ),
        {
            isImmediate: true,
        },
    );

    return (
        <GtkButton
            iconName="edit-paste-symbolic"
            tooltipText="Paste"
            sensitive={hasText}
            onClicked={onPaste}
        />
    );
};
```

For a signal of an element you render, use its `on…` prop instead.

`useSignal` holds the object while the component is mounted. Outside a component, a handler connected with `connect` or `on` does not keep its object alive. Once only JavaScript holds an object, such as a file monitor or a D-Bus proxy, and no code can reach it any more, it is garbage-collected within seconds, and its handlers stop running without a warning. A module constant that nothing refers to later does not keep it. Keep a reference where running code still finds it, such as in the function that ends the work:

```ts [src/watch-file.ts]
import * as Gio from "@gtkx/gi/gio";

export const watchFile = (path: string, onChange: () => void) => {
    const monitor = Gio.File.newForPath(path).monitorFile(
        Gio.FileMonitorFlags.NONE,
        null,
    );
    monitor.connect("changed", onChange);
    return () => {
        monitor.cancel();
    };
};
```

The monitor reports changes for as long as the caller keeps the returned function. React keeps it when an effect returns it as its cleanup.

A signal's default handler is the native code that does its work, such as inserting the text of a text buffer's `insert-text`. For a signal that [runs it last](https://docs.gtk.org/gobject/concepts.html#signal-emission), as `insert-text` does, handler props and `useSignal` run before it. To run after it, keep the element's object in state from its ref, as in [Objects that JSX creates](#objects-that-jsx-creates), and pass `isAfter: true` to `useSignal`. To change what the user types into a text buffer, handle the buffer's `onEndUserAction` instead, which runs once GTK has finished the edit; changing the buffer from `onChanged` makes GTK warn about invalid iterators:

<<< @/figures/guide/native-state-shortcodes.tsx [src/components/editor.tsx]

## Window breakpoints

The `breakpoints` prop of an `AdwApplicationWindow`, `AdwWindow`, `AdwDialog` or `AdwBreakpointBin` takes `AdwBreakpoint` elements. Each calls `onApply` when its condition starts to hold and `onUnapply` when it stops, so a component can keep the result in state and render another layout. This window moves its view switcher from the header bar to the bottom when it is narrow:

<<< @/figures/guide/native-state-breakpoint.tsx [src/components/main-window.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-native-state-breakpoint-light.png" width="360" height="294" loading="lazy" alt="A narrow window titled Music with a No Albums status page and, at the bottom, a view switcher with Albums selected beside Songs." />
    <img class="result-dark" src="/figures/guide-native-state-breakpoint-dark.png" width="360" height="294" loading="lazy" alt="A narrow window titled Music with a No Albums status page and, at the bottom, a view switcher with Albums selected beside Songs." />
    <figcaption>Captured from the sample above at its smallest size. A wider window shows the view switcher in the header bar.</figcaption>
</figure>

Both handlers need [`flushSync`](/reference/@gtkx/react/index/functions/flushSync). libadwaita calls them while it lays out a frame, and React would otherwise commit the state after that frame, so a window that opens narrow would show the wide layout first.

Give the window a `widthRequest` and a `heightRequest` that the narrow layout fits: libadwaita lets a window with breakpoints shrink below what its content needs.

## Names no GIR declares

GStreamer plugins and other loadable modules register their types at run time, so no GIR declares their properties and signals, and TypeScript rejects their names. Mark such a name with `GObject.undeclared`, and the hooks, `GObject.getProperty`, `on` and `emit` accept it. GObject looks it up on the instance, and the values it reads or hands a handler are typed `unknown`:

```tsx [src/components/volume.tsx]
import * as GObject from "@gtkx/gi/gobject";
import * as Gst from "@gtkx/gi/gst";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { useProperty, useSignal } from "@gtkx/react";

export const Volume = ({ playbin }: { playbin: Gst.Element }) => {
    const volume = useProperty(playbin, GObject.undeclared("volume"));

    useSignal(playbin, GObject.undeclared("source-setup"), (source) => {
        if (source instanceof Gst.Element) source.setProperty("blocksize", 65536);
    });

    return <GtkLabel label={`Volume ${String(volume)}`} />;
};
```

A name the types declare needs no mark, so `tsc` still catches a misspelled one. It catches a misspelled property after `notify::` only with the [`v3ExactPropTypes`](./upgrading-to-3.md) flag.

## Running code every frame

`useTickCallback(widget, callback)` adds a [tick callback](https://docs.gtk.org/gtk4/method.Widget.add_tick_callback.html) to a widget while the component is mounted. GTK runs it once a frame, before it lays out and draws the frame, with the widget and its frame clock. Each frame runs the callback from the latest render, and passing `null` for the widget stops it:

```tsx [src/components/orbit.tsx]
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkDrawingArea } from "@gtkx/jsx/gtk";
import { useTickCallback } from "@gtkx/react";
import { useRef, useState } from "react";

export const Orbit = ({ isRunning }: { isRunning: boolean }) => {
    const [area, setArea] = useState<Gtk.DrawingArea | null>(null);
    const angle = useRef(0);

    useTickCallback(isRunning ? area : null, (widget, clock) => {
        angle.current = Number(clock.getFrameTime()) / 1_000_000;
        widget.queueDraw();
    });

    return (
        <GtkDrawingArea
            ref={setArea}
            contentWidth={96}
            contentHeight={96}
            drawFunc={(_area, cr, width, height) => {
                cr.arc(
                    width / 2 + 32 * Math.cos(angle.current),
                    height / 2 + 32 * Math.sin(angle.current),
                    6,
                    0,
                    2 * Math.PI,
                );
                cr.fill();
            }}
        />
    );
};
```

## Acting after layout

Effects run before GTK lays out the widgets a commit adds, so a call that needs a new widget's size or position, such as scrolling it into view or focusing it, has nothing to work with there. `useAfterLayout(widget, action)` runs the action once GTK has laid the widget out, before it draws the frame:

```tsx [src/components/results.tsx]
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { useAfterLayout } from "@gtkx/react";
import { useState } from "react";

type ResultsProps = { results: string[]; selected: string };

export const Results = ({ results, selected }: ResultsProps) => {
    const [row, setRow] = useState<Gtk.Button | null>(null);

    useAfterLayout(row, (widget) => widget.grabFocus());

    return (
        <GtkScrolledWindow vexpand>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                {results.map((result) => (
                    <GtkButton
                        key={result}
                        label={result}
                        ref={result === selected ? setRow : undefined}
                    />
                ))}
            </GtkBox>
        </GtkScrolledWindow>
    );
};
```

The action runs once for each widget. To act again after a commit that resizes a widget already shown, such as a zoom that also scrolls, pass the values that change with it as the third argument. The scroll waits until the content has its new width, which an effect would run too early for:

```tsx
useAfterLayout(
    timeline,
    () => scrolledWindow?.getHadjustment()?.setValue(offset),
    [offset],
);
```

### Opening a text view at a line

GTK measures the lines of a text view in idle callbacks that follow the layout, so in a long text a scroll from `useAfterLayout` alone stops at the wrong line. Scroll from an idle callback of default priority, which GLib runs once GTK has measured them:

<<< @/figures/guide/native-state-text-line.tsx [src/components/text-at-line.tsx]

## The application

`useApplication()` returns the `Gtk.Application` of the nearest [application element](/guide/application-lifecycle#the-application-element), and throws outside one:

```tsx [src/hooks/use-notify.ts]
import * as Gio from "@gtkx/gi/gio";
import { useApplication } from "@gtkx/react";

export const useNotify = (): ((title: string) => void) => {
    const application = useApplication();

    return (title) => {
        application.sendNotification(null, Gio.Notification.new(title));
    };
};
```

Use it for the application's own methods: notifications, its D-Bus connection ([Exporting an object](/guide/dbus#exporting-an-object)), its windows, or a [`hold()`](/guide/application-lifecycle#when-the-app-ends) for background work.

## TanStack Query

[TanStack Query](https://tanstack.com/query/latest) learns about window focus and the network from the browser's `window`, which a GTKX app does not have. Connect it to GTK and GIO where you create the client:

```tsx [src/query-provider.tsx]
import * as Gio from "@gtkx/gi/gio";
import {
    environmentManager,
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from "@tanstack/react-query";
import { type ReactNode, useEffect } from "react";

environmentManager.setIsServer(() => false);

onlineManager.setEventListener((setOnline) => {
    const monitor = Gio.NetworkMonitor.getDefault();
    setOnline(monitor.getNetworkAvailable());
    monitor.on("network-changed", setOnline);

    return () => monitor.off("network-changed", setOnline);
});

const queryClient = new QueryClient();

export const QueryProvider = ({ children }: { children: ReactNode }) => {
    useEffect(() => () => queryClient.clear(), []);

    return (
        <QueryClientProvider client={queryClient}>
            {children}
        </QueryClientProvider>
    );
};
```

- Without `setIsServer`, TanStack Query acts as on a server: it retries no failed query and ignores `refetchInterval`.
- `onlineManager` pauses queries and mutations while the network is down, and resumes them when it returns.
- `queryClient.clear()` cancels the timers of the queries that no component uses any more. Otherwise, they keep the process running after the last window closes, for five minutes by default.

Then refetch stale queries when a window becomes active:

```tsx [src/app.tsx]
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { quit } from "@gtkx/react";
import { focusManager } from "@tanstack/react-query";
import { Board } from "./board.js";
import { QueryProvider } from "./query-provider.js";

export const App = () => (
    <QueryProvider>
        <AdwApplication>
            <AdwApplicationWindow
                title="Board"
                onNotifyIsActive={(isActive) => {
                    if (isActive) focusManager.onFocus();
                }}
                onCloseRequest={quit}
            >
                <Board />
            </AdwApplicationWindow>
        </AdwApplication>
    </QueryProvider>
);
```

## Settings

<span id="your-app-s-schema"></span><span id="the-settings-instance"></span><span id="reading-and-writing-a-key"></span><span id="binding-a-key-to-a-property"></span><span id="system-schemas"></span>Preferences stored in GSettings have their own page, [Settings](/guide/settings).
