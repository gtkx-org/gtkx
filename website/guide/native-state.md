---
title: "Native State"
description: "Follow GObject properties, signals and list models from components, run code after layout, and reach the application."
---

# Native State

<span id="settings"></span><span id="your-app-s-schema"></span><span id="the-settings-instance"></span><span id="reading-and-writing-a-key"></span><span id="binding-a-key-to-a-property"></span><span id="system-schemas"></span>Some state is kept in native objects rather than in React: the dark style in `Adw.StyleManager`, the clipboard's contents, the user's preferences in [GSettings](/guide/settings). Props cover the objects JSX renders; these hooks cover everything else and the objects you hold through a ref.

<span id="window-breakpoints"></span>[Adaptive Layouts](/guide/adaptive-layouts) covers layouts that follow the window's width, and <span id="tanstack-query"></span>[React Libraries](/guide/react-libraries) connects libraries such as TanStack Query to GTK.

## Following a property

<span id="names-no-gir-declares"></span>[`useProperty(object, name)`](/reference/@gtkx/react/index/functions/useProperty) returns a GObject property's current value and re-renders when it changes. Property names are camelCase, as in props:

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

Read a native value through the hook rather than with a getter such as `adjustment.getValue()` during render. A change of the value does not render the component, and when the component renders for another reason, the React Compiler can reuse the first result.

<span id="binding-properties"></span>Outside a component, [`bindProperty`](https://docs.gtk.org/gobject/method.Object.bind_property.html) keeps a property of one object in step with a property of another.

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

[`useListModelItems(model, itemClass)`](/reference/@gtkx/react/index/functions/useListModelItems) returns the items of a `Gio.ListModel` as an array and re-renders when the model changes. The hook follows the list, not the properties of its items, so give each item a component that follows them:

<<< @/figures/guide/native-state-monitor-list.tsx [src/components/monitor-list.tsx]

The rows keep no state, so the sample uses the position as the `key`.

Outside a component, every `Gio.ListModel` is iterable: `[...model]` and `for…of` read its items once. Render a large model through a [list view](/guide/advanced-lists#native-models). <span id="one-property-of-every-item"></span>[Advanced Lists](/guide/advanced-lists#follow-a-property-of-every-item) shows how to follow one property of every item.

## Connecting a signal

[`useSignal(object, signal, handler)`](/reference/@gtkx/react/index/functions/useSignal) connects a handler for the component's lifetime and reconnects when the object changes. `isImmediate: true` also runs it once, with no arguments, when it connects, which reads the initial state:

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

`useSignal` holds the object while the component is mounted. Outside a component, keep a reference to the object, or its handlers [stop running](/guide/troubleshooting#a-handler-connected-outside-a-component-stops-running) once JavaScript collects it.

## Acting after layout

Effects run before GTK lays out the widgets a commit adds, so a call that needs a new widget's size or position, such as scrolling it into view, has nothing to work with there. [`useAfterLayout(widget, action)`](/reference/@gtkx/react/index/functions/useAfterLayout) runs the action once GTK has laid the widget out, before it draws the frame. Here, focusing the row also scrolls to it, which it would not do in an effect:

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

<span id="opening-a-text-view-at-a-line"></span>To scroll a text view to a line, see [Text Editing](/guide/text-editing#open-at-a-line). <span id="running-code-every-frame"></span>To run code in every frame instead, use [`useTickCallback`](/reference/@gtkx/react/index/functions/useTickCallback).

## The application

[`useApplication()`](/reference/@gtkx/react/index/functions/useApplication) returns the `Gtk.Application` of the nearest [application element](/guide/application-lifecycle#the-application-element):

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
