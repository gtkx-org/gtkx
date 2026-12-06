---
__default__: minor
---

You can read a `Gio.InputStream` to its end with `for await`, which yields each chunk as a `Uint8Array`, and list a `Gio.FileEnumerator` with `for await`, which yields each `Gio.FileInfo`. The stream or enumerator closes when the loop finishes, breaks, returns or throws, and when a read fails.
