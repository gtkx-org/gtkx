---
__default__: minor
---

The new flag `future.v3ExactPropTypes` makes the types refuse what GTKX cannot use: an element for a prop that only refers to a widget, text in a slot, a misspelled `notify::` name and a write to a read-only record in a signal handler prop.
