---
__default__: minor
---

`gl.readPixels`, the texture uploads and the other pixel transfers take a byte offset into the buffer bound to `PIXEL_PACK_BUFFER` or `PIXEL_UNPACK_BUFFER` in place of pixel data, as in WebGL 2, so several reads or uploads can share one buffer.
