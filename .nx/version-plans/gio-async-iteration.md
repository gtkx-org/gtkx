---
__default__: minor
---

Read a `Gio.InputStream` with `for await`, which yields each chunk as a `Uint8Array`, and list a `Gio.FileEnumerator` the same way; the stream or enumerator closes when the loop ends or a read fails. `Gsk.Transform` steps such as `translate`, `scale` and `rotate` return an identity transform where GTK returns `NULL`, so a chain needs no null checks; `invert()` still returns `null`. `Gtk.Accessible.updateState`, `updateProperty` and `updateRelation` accept plain values, as in `updateState([Gtk.AccessibleState.SELECTED], [true])`. Functions that take a `GLib.Bytes` also accept a `Uint8Array`, which they copy. Native calls accept typed arrays and `DataView`s over a `SharedArrayBuffer`: a synchronous call works on the shared memory, an asynchronous one on a copy. Returned byte arrays are typed `Uint8Array<ArrayBuffer>`, so `Blob`, `fetch` and Web Crypto accept them without a cast, and type-checking an app now needs TypeScript 6 or later.
