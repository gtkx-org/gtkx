---
__default__: patch
---

`userEvent.click` on an already selected row or child of a list box or flow box that does not activate on a single click now emits `row-selected` and `selected-rows-changed`, or `selected-children-changed`, again, as GTK does.
