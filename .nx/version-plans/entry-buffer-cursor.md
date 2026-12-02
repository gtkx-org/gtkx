---
__default__: minor
---

When GTKX writes new text to an entry buffer, such as a `GtkEntryBuffer` in the `buffer` prop of a `GtkEntry` whose `onChanged` handler uppercases or filters the input, the entry keeps its cursor and selection where they were, moved back within the text when it gets shorter, instead of jumping to the start. Typing `1a2` into such an entry that keeps only digits now shows `12` with the cursor at the end.
