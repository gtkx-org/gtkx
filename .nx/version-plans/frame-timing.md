---
__default__: patch
---

GTK paints an animated `style`, and an animated component that re-renders, in the frame that computes the value rather than the next one. A transition that adds elements with a `style` prop restyles the window once, when React commits it.
