---
title: "Native State"
description: "Follow GObject properties, signals and list models from components, bind properties together, run code every frame or after layout, and reach the application."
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

Read a native value through the hook rather than with a getter such as `adjustment.getValue()` during render. GTKX compiles components with the React Compiler [by default](/reference/@gtkx/config/index/type-aliases/Config#reactcompiler), which keeps what a component computes from a prop until the prop changes. A native object stays the same object when its values change, so the component keeps showing the first value it read.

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

`useListModelItems(model, itemClass)` returns the items of a `Gio.ListModel` as an array and re-renders when the model changes. The class checks the items and gives them their type:

```tsx [src/components/monitor-list.tsx]
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { useListModelItems } from "@gtkx/react";

export const MonitorList = ({ display }: { display: Gdk.Display }) => {
    const monitors = useListModelItems(display.getMonitors(), Gdk.Monitor);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            {monitors.map((monitor) => (
                <GtkLabel
                    key={monitor.getConnector()}
                    label={monitor.getDescription() ?? ""}
                />
            ))}
        </GtkBox>
    );
};
```

Outside a component, every `Gio.ListModel` is iterable: `[...model]` and `for…of` read its items once. The hook copies the whole model on every change, so render a large model through a list view, as [Native models](/guide/components#native-models) shows.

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

A signal's default handler is the native code that does its work, such as inserting the text of a text buffer's `insert-text`. For a signal that [runs it last](https://docs.gtk.org/gobject/concepts.html#signal-emission), as `insert-text` does, handler props and `useSignal` run before it. To run after it, keep the element's object in state from its ref, as in [Objects that JSX creates](#objects-that-jsx-creates), and pass `isAfter: true` to `useSignal`. To change what the user types into a text buffer, handle the buffer's `onEndUserAction` instead, which runs once GTK has finished the edit; changing the buffer from `onChanged` makes GTK warn about invalid iterators:

<<< @/figures/guide/native-state-shortcodes.tsx [src/components/editor.tsx]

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

A name the types declare needs no mark, so `tsc` still catches a misspelt one.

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

## Settings

<span id="your-app-s-schema"></span><span id="the-settings-instance"></span><span id="reading-and-writing-a-key"></span><span id="binding-a-key-to-a-property"></span><span id="system-schemas"></span>Preferences stored in GSettings have their own page, [Settings](/guide/settings).
