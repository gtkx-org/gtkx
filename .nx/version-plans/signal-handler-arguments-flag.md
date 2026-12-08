---
__default__: minor
---

The `v3SignalHandlerArguments` future flag hands signal handlers an array without the separate argument that holds its length, so an `open` handler on `Gio.Application` receives `(files, hint)`, and what a `GObject.Value` argument holds, so the `onDrop` handler of a `GtkDropTarget` and the tab view navigator's `onExtraDragDrop` receive the dropped `Gdk.Texture` or `Gdk.FileList`. Emitting such a signal takes the same arguments and computes each length from its array, so `application.emit("open", files, hint)` now works. GTKX 3 will make this the default.
