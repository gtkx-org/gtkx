---
title: "Controlled Props"
description: "Keep the props users edit at the value the app renders with the v3ControlledRestore future flag."
---

# Controlled Props

The `v3ControlledRestore` [future flag](/guide/configuration-and-codegen#future-flags) keeps props that hold state the user edits at the value the app renders, as React DOM does for a controlled input. It will become the default in the next major version.

## Restoring the rendered value

<span id="covered-props"></span><span id="text-buffers-and-undo"></span>When the user, or GTK itself, changes the value of [a prop the flag covers](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3controlledrestore), GTKX restores the rendered value before the next frame, unless a handler renders the new value or another one, such as uppercased text. Rendering the element again also resets a widget that holds another value. Leaving the prop out, or passing `undefined`, leaves the value to the widget; removing the prop keeps the value the widget holds.

Props that GTKX adds to a widget, such as `selectedIndex` on `GtkListBox` and `GtkFlowBox` and `page` on `AdwCarousel`, return to the rendered value with or without the flag.

The flag covers the `text` prop of a text buffer, but not text given to the buffer [as children](/guide/jsx-elements#text-tags), because GTK cannot take back a child anchor that the user deleted. That text stays as the user edits it, even when a handler refuses the edit, until the app renders different text.

## Updating from a handler

Render the new value while the handler runs. An update made later, after an `await`, inside `startTransition`, or from a signal GTK delays, comes after the restore, so the widget shows the old value until it commits. On a `GtkSearchEntry`, update `text` from `onChanged`: `onSearchChanged` runs after GTK's search delay, so every keystroke is restored before it arrives.

## Windows, popovers and menus

The flag also covers `visible` on windows and popovers and `active` on `GtkMenuButton`. GTKX refuses every close request of a window given `visible`, including one from `close()`, once `onCloseRequest` has run, so the window stays open until the app renders `visible={false}`. That hides it without destroying it: it stays one of the application's windows and keeps the app running, and `visible={true}` shows it again. GTKX refuses after GTK's default handler, so a handler connected to run after it, as `useSignal` does with `isAfter: true`, never sees the close; handle it in `onCloseRequest` or a handler connected without `isAfter`.

A window that passes `visible` without setting it to `false` from `onCloseRequest` can no longer be closed by the user. [Closing](/guide/modals-and-portals#closing) lists the handler that answers each close.

## Declaring controlled props

GTKX knows the controlled props of GTK and Adwaita widgets. For a prop it does not cover, such as one on a widget from another library, declare it under the widget's GLib type name in `gtkx.config.ts`, with the signal the widget emits when the user changes it:

```ts
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.App",
    elements: {
        config: {
            GtkScaleButton: { controlledProps: { value: { signal: "value-changed" } } },
        },
    },
});
```

The prop then works as a built-in one: subtypes inherit it, codegen gives the element its `default*` prop, here `defaultValue`, and the flag restores its rendered value. An entry for a prop that GTKX already covers replaces the built-in one. Codegen fails when the type has no property by that name that can be written after construction, or lacks a signal or prop the entry names. [`ControlledProp`](/reference/@gtkx/config/index/type-aliases/ControlledProp) describes the other fields, such as `reportedBy` for further signals that report the same change.
