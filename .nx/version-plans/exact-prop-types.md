---
__default__: minor
---

The new flag `future.v3ExactPropTypes` makes the types refuse what GTKX cannot use, such as an element for a prop that only refers to a widget, text in a slot, a misspelled `notify::` name or a number key that `useBindSetting` would bind to an enum property.
