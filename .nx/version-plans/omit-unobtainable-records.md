---
__default__: patch
---

The bindings now leave out records without fields and interface type structs that no app can construct or receive, such as `GLib.Timer` and `GLib.StringChunk`, and the functions that need one as an argument.
