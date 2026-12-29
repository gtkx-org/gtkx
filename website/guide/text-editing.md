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

With `text` or children, an editable view copies the whole text into state on each keystroke, and React renders all of it again. Start an editor from a buffer your app creates instead, and change its text with the buffer's methods:

<<< @/figures/guide/jsx-elements-editor.tsx [src/components/editor.tsx]

- `beginUserAction` and `endUserAction` make the changes between them one undo step.
- `useProperty` follows the buffer's properties, such as `hasSelection` or `canUndo`. To run code after each edit, such as an autosave, connect to the buffer's `changed` signal with [`useSignal`](/guide/native-state#connecting-a-signal).
- `setText` replaces the whole text, as when the user opens another document, and clears the undo history. With `defaultText`, give the buffer element a new `key` instead.
- Inserting a child anchor clears the undo history. Without [Glitter](/guide/configuration-and-codegen#gtk-from-glitter), insert child anchors and images between `beginIrreversibleAction` and `endIrreversibleAction`, or a later undo can delete the wrong characters.

For a `GtkSourceView`, create a `GtkSource.Buffer` in the same way.

## Change what the user types

When your state owns the text, format it in the `onChanged` handler and render the result.

When the buffer owns the text, handle `onEndUserAction`, which runs once GTK has finished the edit. Inserting or deleting text in `onChanged` makes GTK warn about invalid iterators:

<<< @/figures/guide/native-state-shortcodes.tsx [src/components/editor.tsx]

Cursor positions and iterators count characters, not the units that index a JavaScript string. See [Text offsets](/guide/native-values#text-offsets) before you mix the two.

## Style ranges of text

A `GtkTextBuffer` takes its text as children. Wrap a range of that text in a `GtkTextTag` element to style the range with the tag's properties:

<<< @/figures/guide/jsx-elements-text-tags.tsx [src/shopping-list.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-jsx-elements-text-tags-light.png" width="360" height="200" loading="lazy" alt="A window titled GtkTextView with three lines: Call Ada in plain text, Buy brushes struck through, and Buy paint in bold." />
    <img class="result-dark" src="/figures/guide-jsx-elements-text-tags-dark.png" width="360" height="200" loading="lazy" alt="A window titled GtkTextView with three lines: Call Ada in plain text, Buy brushes struck through, and Buy paint in bold." />
    <figcaption>Captured from the <a href="#style-ranges-of-text">text tag sample</a> above.</figcaption>
</figure>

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

In an [editor](#choose-who-owns-the-text), declare the tags in the buffer's tag table and style ranges with its `applyTagByName` method instead:

```tsx
<GtkTextBuffer
    ref={bufferRef}
    tagTable={
        <GtkTextTagTable>
            <GtkTextTag name="heading" weight={Pango.Weight.BOLD} />
            <GtkTextTag name="typo" underline={Pango.Underline.ERROR} />
        </GtkTextTagTable>
    }
/>
```

For a buffer your app creates, add the tags to its `tagTable` with `add`.

## Widgets over text

A `GtkTextChildAnchor` element holds a widget between two characters of a buffer, and adds a character to its text. To show widgets over the text and leave the buffer as it is, pass them as the `overlay` of the `GtkTextView`. Wrap each one in a [`GtkTextViewOverlayChild`](/reference/@gtkx/react/index/variables/GtkTextViewOverlayChild), whose `position` returns its place in buffer coordinates.

## Open at a line

<span id="extend-a-selection"></span>Move the cursor to the line and scroll to it once the view has a size, in [`useAfterLayout`](/guide/native-state#acting-after-layout):

<<< @/figures/guide/native-state-text-line.tsx [src/components/text-at-line.tsx]

Without Glitter, GTK measures the lines of a long text only after the layout, and the scroll stops at the wrong line. Call `scrollToMark` from a `GLib.idleAdd` callback of default idle priority there.
