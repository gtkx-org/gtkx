---
__default__: patch
---

A tab moved to a window that already has a tab with its route key gets a new key there, so that both tabs keep their own title, params and screen. In a window whose last tab moved away, `navigate` and `openTab` open a new tab.
