---
__default__: patch
---

`userEvent.keyboard` and `gtkx_press_keys` now wait until a dialog or modal window that has just opened has the focus. A key pressed right after it opened, such as `{Escape}`, used to go to the window behind it or to be refused.
