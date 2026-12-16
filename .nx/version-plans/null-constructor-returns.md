---
__default__: patch
---

A constructor whose type promises an instance, such as `GLib.Variant.newObjectPath`, now throws an `Error` when its C function rejects an argument and returns NULL, and constructors documented to return NULL, such as `WebKit.WebViewSessionState.new`, are typed as nullable.
