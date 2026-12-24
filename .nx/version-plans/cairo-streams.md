---
__default__: minor
---

`PdfSurface`, `SvgSurface` and `PsSurface` can pass their output to a function with `createForStream()`, as images can with `writeToPngStream()`. `setMimeData()` lets a PDF embed a photo's own JPEG bytes instead of its much larger pixels.
