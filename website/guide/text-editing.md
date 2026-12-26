---
title: "Text Editing"
description: "Build editors on text buffers, with tags, widgets over text and undo."
---

# Text Editing

A `GtkTextView` shows the text of a `GtkTextBuffer`, which also holds the cursor, the styles and the undo history. This page is for an app with an editor, or one that styles or edits text while the user types. For a single field, see [Controlled Props](/guide/controlled-props).

## Choose who owns the text

Choose how to give the buffer its text by who changes it:

| Text                                                   | Owned by         | Use it for                                                                          |
| ------------------------------------------------------ | ---------------- | ----------------------------------------------------------------------------------- |
| `text` on `<GtkTextBuffer>`                            | Your app's state | A short text that a handler formats or checks, or that your app also replaces       |
| [Children](#style-ranges-of-text) of `<GtkTextBuffer>` | Your app's state | Text to display with styles, images or widgets, or a short field with styled ranges |
| `defaultText` on `<GtkTextBuffer>`                     | The buffer       | An editor whose text only the user changes                                          |
| The view's `buffer`, set to a buffer your app creates  | The buffer       | An editor whose text your code also changes, or a buffer that several views show    |

The [`v3ControlledRestore`](/guide/controlled-props#restoring-the-rendered-value) flag restores `text`, but not children.

With `text` or children, an editable view copies the whole text into state on each keystroke, and React renders all of it again. Start an editor from a buffer your app creates instead, and change its text with the buffer's methods:

<<< @/figures/guide/jsx-elements-editor.tsx [src/components/editor.tsx]

- `beginUserAction` and `endUserAction` make the changes between them one undo step.
- `useProperty` follows the buffer's properties, such as `hasSelection` or `canUndo`. To run code after each edit, such as an autosave, connect to the buffer's `changed` signal with [`useSignal`](/guide/native-state#connecting-a-signal).
- `setText` replaces the whole text, as when the user opens another document, and clears the undo history. With `defaultText`, give the buffer element a new `key` instead.
- GTK's undo history leaves out images and child anchors. Insert one between `beginIrreversibleAction` and `endIrreversibleAction`, which clear the history. Otherwise, a later undo can delete the wrong characters.

For a `GtkSourceView`, create a `GtkSource.Buffer` in the same way.

## Change what the user types

When your state owns the text, format it in the `onChanged` handler and render the result. The cursor stays with the characters around it. To put it after text that you add, call `placeCursor` on the buffer, or `selectRegion` on an entry, in a layout effect.

When the buffer owns the text, handle `onEndUserAction`, which runs once GTK has finished the edit. Calling the buffer's methods from `onChanged` makes GTK warn about invalid iterators:

<<< @/figures/guide/native-state-shortcodes.tsx [src/components/editor.tsx]

Cursor positions and iterators count characters, not the units that index a JavaScript string. See [Text offsets](/guide/calling-native-apis#text-offsets-and-string-lengths) before you mix the two.

## Style ranges of text

A `GtkTextBuffer` takes its text as children. Wrap a range of that text in a `GtkTextTag` element to style the range with the tag's properties:

<<< @/figures/guide/jsx-elements-text-tags.tsx [src/shopping-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-jsx-elements-text-tags-light.png" width="360" height="200" loading="lazy" alt="A window titled GtkTextView with three lines: Call Ada in plain text, Buy brushes struck through, and Buy paint in bold." />
    <img class="result-dark" src="/figures/guide-jsx-elements-text-tags-dark.png" width="360" height="200" loading="lazy" alt="A window titled GtkTextView with three lines: Call Ada in plain text, Buy brushes struck through, and Buy paint in bold." />
    <figcaption>Captured from the <a href="#style-ranges-of-text">text tag sample</a> above.</figcaption>
</figure>

When a text has many ranges of a few styles, as highlighted code does, give each style's elements the same `name`, so that they share one native tag:

```tsx
<GtkTextBuffer>
    {tokens.map(({ start, kind, text }) => (
        <GtkTextTag key={start} name={kind} foreground={colors[kind]}>
            {text}
        </GtkTextTag>
    ))}
</GtkTextBuffer>
```

In a short editable field, keep the text in state from the buffer's `onChanged` handler and render it split around each styled range, so the tags follow what the user types. Pass `true` to `getText` so that it also returns text that an `invisible` tag hides, as this buffer does from `foldStart` on. Otherwise, the next keystroke deletes that text:

```tsx
<GtkTextBuffer
    onChanged={(buffer) =>
        setText(
            buffer.getText(buffer.getStartIter(), buffer.getEndIter(), true),
        )
    }
>
    {text.slice(0, foldStart)}
    <GtkTextTag invisible>{text.slice(foldStart)}</GtkTextTag>
</GtkTextBuffer>
```

In an [editor](#choose-who-owns-the-text), add the tags to the buffer's tag table and style ranges with its `applyTag` method instead.

## Widgets over text

A `GtkTextChildAnchor` element holds a widget between two characters of a buffer, and adds a character to its text. To show widgets over the text and leave the buffer as it is, pass them as the `overlay` of the `GtkTextView`. Wrap each one in a `GtkTextViewOverlayChild`, whose `position` returns its place in buffer coordinates:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { GtkCheckButton, GtkTextBuffer, GtkTextView } from "@gtkx/jsx/gtk";
import { GtkTextViewOverlayChild } from "@gtkx/react";

const startOfLine = (view: Gtk.TextView, line: number) =>
    view.getIterLocation(view.getBuffer().getIterAtLine(line)[1]);

type Task = { line: number; title: string };

const Note = ({ text, tasks }: { text: string; tasks: Task[] }) => (
    <GtkTextView
        leftMargin={30}
        overlay={tasks.map(({ line, title }) => (
            <GtkTextViewOverlayChild
                key={title}
                position={(view) => ({ x: 0, y: startOfLine(view, line).y })}
            >
                <GtkCheckButton accessibleLabel={title} />
            </GtkTextViewOverlayChild>
        ))}
    >
        <GtkTextBuffer>{text}</GtkTextBuffer>
    </GtkTextView>
);
```

## Open at a line

GTK measures the lines of a text view in idle callbacks that follow the layout, so in a long text a scroll from [`useAfterLayout`](/guide/native-state#acting-after-layout) alone stops at the wrong line. Scroll from an idle callback of default priority, which GLib runs once GTK has measured them:

<<< @/figures/guide/native-state-text-line.tsx [src/components/text-at-line.tsx]

## Extend a selection

A text view emits `extend-selection` to turn a double or triple click into a word or a line. Its handler moves the `start` and `end` iterators that it receives, and the view selects the text between them. Your code can emit the signal too, and then read the bounds from its own iterators. After this call, `start` and `end` bound the word around offset 8:

```ts
const start = buffer.getIterAtOffset(8);
const end = buffer.getIterAtOffset(8);
view.emit(
    "extend-selection",
    Gtk.TextExtendSelection.WORD,
    buffer.getIterAtOffset(8),
    start,
    end,
);
```

An iterator keeps its buffer alive. A handler connected to a buffer that captures one of its iterators therefore keeps the buffer until you disconnect the handler.
