---
__default__: minor
---

`userEvent.hover`, `click`, `dblClick`, `tripleClick` and `pointer` take an `x` and `y` in the widget, as do the MCP server's new `gtkx_hover` tool, `gtkx_click` and `gtkx_pointer`, and `hover` now moves the pointer on from where the last `hover` left it, sending `leave`, `enter` and `motion` to the motion controllers as GTK does.
