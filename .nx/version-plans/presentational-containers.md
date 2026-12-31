---
__default__: patch
---

With `future.v3SpokenNames`, role queries now skip what is inside a widget with the role `NONE` or `PRESENTATION`, such as the button of an `AdwSpinRow`. Pass `hidden: true` to find it.
