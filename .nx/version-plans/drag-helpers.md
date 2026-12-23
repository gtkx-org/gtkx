---
__default__: patch
---

`userEvent.dragAndDrop` now drags items out of lists with rubber-band selection, handles shown on hover, content in windows wider than the display and popovers of windows that grew after they opened. `drag` measures each offset from where the widget is by then, so a widget that follows the pointer falls behind it.
