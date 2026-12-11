---
__default__: patch
---

`userEvent.drop` and `userEvent.dragAndDrop` now accept boxed instances and GObjects such as a `Gdk.FileList`, a `Gdk.Texture` or a `Gio.File` as content, and offer a GObject as each of its classes and interfaces, so a target that asks for `Gdk.Texture` or `Gio.File` accepts it.
