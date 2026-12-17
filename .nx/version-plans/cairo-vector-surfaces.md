---
__default__: minor
---

`PdfSurface`, `SvgSurface` and `PsSurface` export a Cairo drawing to PDF, SVG and PostScript files, and `ImageSurface.setData()` copies pixels computed in JavaScript into an image surface. `Surface.finish()` now throws when a surface's file could not be written, and `Region.getRectangle()` for an index the region does not have.
