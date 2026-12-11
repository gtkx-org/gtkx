---
__default__: patch
---

A callback, signal handler or virtual method that native code calls with an object now finds the object's JavaScript wrapper without a second native lookup, and a `notify` handler resolves its `GObject.ParamSpec` faster, so each call takes less CPU.
