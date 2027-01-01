---
__default__: patch
---

`gtkx_get_widget_props` now reports `isVisible: false` for a widget in a hidden parent, a closed popover or a stack page that is not shown.
