---
__default__: patch
---

When GTKX writes new text to an editable widget, such as a `GtkEntry` whose `onChanged` handler uppercases or filters the input, the cursor and selection stay where they were, moved back within the text when it gets shorter, instead of jumping to the start. Typing `1a2` into an entry that keeps only digits now shows `12` with the cursor at the end.
