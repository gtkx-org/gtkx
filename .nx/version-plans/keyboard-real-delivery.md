---
__default__: patch
---

`userEvent.keyboard` now delivers keys as real ones: printable keys type into a focused text field without selecting its text first, and keys for a widget that cannot take focus go to the window's focus widget instead of that widget.
