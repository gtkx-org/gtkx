---
__default__: minor
---

`userEvent.drop` and `userEvent.dragAndDrop` now drag with the headless display's pointer: drop targets get a real `Gdk.Drop` with `accept`, `enter`, `motion` and `leave`, only the first target that accepts the content receives it, and boxed values and GObjects such as a `Gdk.FileList` or a `Gio.File` work as content. They drop at the center of the target when you give no point, instead of at its top-left corner.
