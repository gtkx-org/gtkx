---
__default__: minor
---

`GioUnix.mountFree`, `GstRtsp.rtspRangeFree`, `Soup.headerFreeParamList`, the free functions of `Poppler.Page` and [a few others](https://gtkx.dev/guide/updating#removed-in-2-7) are no longer generated, because the wrapper releases the value it holds.
