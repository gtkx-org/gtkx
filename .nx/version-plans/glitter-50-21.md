---
__default__: patch
---

The native addon is built against Glitter 50.21, in which the back button of a popover menu's submenu no longer logs a critical after `visibleSubmenu` opened the submenu, and a menu entry no longer stays expanded for assistive technologies after its submenu closes, under `v3UseGlitter`.
