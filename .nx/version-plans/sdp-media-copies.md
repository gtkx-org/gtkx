---
__default__: patch
---

`GstSdp.SDPMessage.addMedia()` adds a copy of the media, so reading the media afterward no longer ends the app. Using a message after its `uninit()` throws instead of ending the app.
