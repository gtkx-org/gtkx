---
__default__: patch
---

A long wrapped paragraph in a text view no longer delays the window or page that shows it. A window mounted with `visible` now calls `onRealize` and `onMap` once its refs are set, and selects the default text of the entry it focuses.
