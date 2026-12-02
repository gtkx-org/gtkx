---
__default__: patch
---

When GTKX writes new text to an editable widget, an entry buffer or a text buffer, such as a `GtkEntry` whose `onChanged` handler uppercases or filters the input, the cursor and selection stay where they were, moved back within the text when it gets shorter, instead of jumping to the start or, in a text view, to the end. Typing `1a2` into an entry that keeps only digits now shows `12` with the cursor at the end, and typing in the middle of a text view no longer sends the following keystrokes to the end.
