---
__default__: minor
---

`PdfSurface`, `SvgSurface` and `PsSurface` can pass their output to a function with `createForStream()`, as images can with `writeToPngStream()`, and `setMimeData()` lets a PDF embed a photo's own JPEG bytes. `markDirty()` and `markDirtyRectangle()` no longer abort the app after another drawing used the surface as its source.
