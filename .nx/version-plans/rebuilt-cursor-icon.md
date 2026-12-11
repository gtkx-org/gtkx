---
__default__: patch
---

`GdkCursor` and `GThemedIcon` elements now build a new object when a prop changes instead of throwing, so a widget's `cursor` or an image's `gicon` can follow state.
