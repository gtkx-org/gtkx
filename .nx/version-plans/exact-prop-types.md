---
__default__: minor
---

The new `future.v3ExactPropTypes` flag makes the types refuse what GTKX cannot use, such as an element for a prop that only refers to a widget, text in a slot or a misspelled `notify::` name. Importing `@gtkx/jsx/adw` no longer makes TypeScript report TS2590 for generic components that pass on their React `ComponentProps`.
