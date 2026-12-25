---
__default__: patch
---

Animating or changing a prop such as `opacity` or a margin no longer writes all of an element's accessible props again, so views that animate many labeled elements spend less time on each frame.
