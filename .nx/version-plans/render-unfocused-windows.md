---
__default__: patch
---

`render()` resolves for a window that the compositor shows without giving it keyboard focus, such as a layer-shell panel with keyboard mode `NONE`, instead of timing out.
