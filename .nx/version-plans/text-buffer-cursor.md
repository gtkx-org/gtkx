---
__default__: patch
---

When GTKX writes new text to a text buffer, such as a `GtkTextBuffer` whose `onChanged` handler uppercases the input, the text view's cursor and selection stay where they were, moved back within the text when it gets shorter, instead of jumping to the end. Typing in the middle of the text no longer sends the following keystrokes to the end.
