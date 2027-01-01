---
__default__: patch
---

On GTK 4.22, serializing or copying a `GObject.Value` for a texture, a pixbuf or a file that holds `null`, or supplying one from a `Gdk.ContentProvider` subclass, no longer ends the app. A picture rejects with `Gio.IOErrorEnum.NOT_FOUND`, and a file is written as an empty text.
