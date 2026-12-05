---
__default__: minor
---

Generated bindings no longer represent native addresses as numbers. Functions, methods, signals and callbacks that take or return a bare `gpointer` or `guintptr`, or a list of them, are no longer generated: for example `GLib.malloc`, `GLib.atomicIntSet`, `GLib.Queue.pushHead`, `GObject.signalHandlerFind` and `Gdk.GLTextureBuilder.setSync`. A pointer type that a library names, such as `Gst.ClockID`, is now an opaque `OpaquePointer` handle that you can only pass back to that library. Where GIR leaves the user data of a callback unannotated, GTKX now supplies it, so `GLib.OptionGroup.new`, `Gdk.GLTexture.new` and similar functions no longer take a user data argument. The count fields that size a pointer array, such as `Pango.GlyphString.numGlyphs`, `Gio.OutputMessage.numVectors` and `GObject.ValueArray.nValues`, are now read-only.
