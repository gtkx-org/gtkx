---
__default__: patch
---

On GTK 4.22, a `GtkSvg` with external resources off no longer ends the app when its SVG links to a picture. It emits `error`, and shows the rest of the document.
