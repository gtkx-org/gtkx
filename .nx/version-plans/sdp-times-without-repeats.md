---
__default__: patch
---

`GstSdp.SDPMessage.addTime()` with an empty list of repeats adds a time without repeats, so writing the message with `asText()` no longer ends the app.
