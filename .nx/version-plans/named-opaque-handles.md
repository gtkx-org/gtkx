---
__default__: patch
---

A pointer type a library names, such as `Gst.ClockID` or `PolkitAgent.RegistrationHandle`, and `@gtkx/gl`'s `GLsync` now take only a handle that a function, callback or signal handed out as that type. Passing a handle of another type, a handle `t.buffer` returned or a typed array throws before the call reaches C.
