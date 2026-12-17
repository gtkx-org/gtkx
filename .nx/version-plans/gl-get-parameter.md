---
__default__: minor
---

`@gtkx/gl` follows WebGL 2 further: `getParameter` and `getIndexedParameter` read context state and limits, pixel transfers take a byte offset into a bound pixel buffer, `getBufferSubData` works on OpenGL ES, and `getDebugMessageLog()` returns the context's debug messages. Pixel calls that take a typed array now throw a `RangeError` while a pixel buffer is bound.
