---
__default__: minor
---

`@gtkx/react` exports `flushSync`, which commits the updates a callback makes before it returns, as React DOM's `flushSync` does. Use it in a handler whose update a later handler in the same GLib main-loop iteration, or the frame that iteration paints, must see, such as a `GtkGLArea`'s `onRender` reading the size `onResize` stored.
