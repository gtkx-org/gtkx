---
__default__: minor
---

The `v3PointerCrossings` future flag makes every pointer helper of `@gtkx/testing` move the pointer onto its target first, as `userEvent.hover` does, so hover handlers and `:hover` styling run in tests that click, drag or scroll. GTKX 3 will make this the default.
