---
__default__: minor
---

`GtkMediaFile` can be rendered, for example as the `mediaStream` of a `GtkVideo`, so a stream's `playing`, `muted` and `volume` follow props. It opens its `file` or `inputStream` when it is created, and a file with another URI builds a new media file and closes the old one. A construct-only prop given a value equal to the one applied, such as a new `Gio.File` for the same file, no longer throws.
