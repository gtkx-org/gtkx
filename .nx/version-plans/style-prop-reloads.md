---
__default__: patch
---

Adding, changing or removing a widget's `style` now reloads only a small group of style rules, so GTK no longer parses the rules of every styled widget again.
