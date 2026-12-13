---
__default__: patch
---

Bindings omit functions whose library keeps a pointer into an argument without a reference or a copy, `Gst.MiniObject.take` and `GstRtp.RTCPBuffer.newTakeData` hand over what they take, and a union member that holds a pointer reads only while the union's tag selects it.
