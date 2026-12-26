---
title: "Controlled Props"
description: "Hold the values users edit in React state, give them a starting value, and keep them at what the app renders with the v3ControlledRestore future flag."
---

# Controlled Props

Some props hold a value that the user changes too, such as the `text` of an entry or the `active` of a switch. Your app holds such a value in state, or gives the widget a starting value and leaves the rest to the user.

## Hold a value or give it a start

To hold the value, render it from state and update the state in the handler that reports the change:

```tsx
<GtkEntry text={name} onChanged={(entry) => setName(entry.getText())} />
```

The handler can also uppercase or format the text, and the field keeps its cursor.

Each prop that the user edits has a `default*` counterpart, such as `defaultText` or `defaultActive`, for a starting value the user then changes freely, as `defaultValue` and `defaultChecked` work in React DOM:

```tsx
<GtkEntry
    defaultText="Untitled"
    onActivate={(entry) => rename(entry.getText())}
/>
```

A `GtkTextView` takes its text through a `GtkTextBuffer`, with the same `text` and `defaultText`. [Text Editing](/guide/text-editing#choose-who-owns-the-text) helps you choose between them for an editor.

## Restoring the rendered value

A handler that refuses what the user typed, such as a letter in a field for digits, renders the same value as before, so GTKX writes nothing and the letter stays. The `v3ControlledRestore` [future flag](/guide/configuration-and-codegen#future-flags) keeps the field at the value the app renders, as React DOM does for a controlled input. It will become the default in the next major version.

<span id="covered-props"></span><span id="text-buffers-and-undo"></span>When the user, or GTK itself, changes the value of [a prop the flag covers](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3controlledrestore), GTKX restores the rendered value before the next frame, unless a handler renders the new value or another one, such as uppercased text. Leaving the prop out, or passing `undefined`, leaves the value to the widget. <span id="declaring-controlled-props"></span>For a widget of another library, [declare the props](/guide/advanced-elements#custom-props) that the flag should cover.

## Updating from a handler

Render the new value while the handler runs. An update made later, after an `await`, inside `startTransition`, or from a signal GTK delays, comes after the restore, so the widget shows the old value until it commits. On a `GtkSearchEntry`, update `text` from `onChanged`: `onSearchChanged` runs after GTK's search delay, so every keystroke is restored before it arrives.

## Windows, popovers and menus

The flag also covers `visible` on windows and popovers and `active` on `GtkMenuButton`. A window given `visible` stays open until the app renders `visible={false}`, so set it from `onCloseRequest`. That hides the window and keeps the app running. [Closing](/guide/modals-and-portals#closing) lists the handler that answers each close.
