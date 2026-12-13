---
__default__: minor
---

The `v3RealKeyEvents` future flag makes `userEvent.keyboard` of `@gtkx/testing` hand each key to GTK as the compositor does, so tests run GTK's own key handling, such as a search entry's key capture, as GTKX 3 will by default.
