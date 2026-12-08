---
__default__: minor
---

Functions that take a `GLib.Bytes` also accept a `Uint8Array`, which the call copies into new bytes, so `Gdk.MemoryTexture.new(width, height, format, pixels, stride)` needs no `GLib.Bytes.new` around the pixels.
