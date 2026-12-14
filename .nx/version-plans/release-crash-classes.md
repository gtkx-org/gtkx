---
__default__: patch
---

Classes whose objects crash the process when released unless their library creates them, such as `Gdk.MemoryTexture` and the WebKit permission requests, refuse `new`, and `Gio.FileEnumerator` and `Gio.FileIOStream` construct only as subclasses that implement their virtual functions.
