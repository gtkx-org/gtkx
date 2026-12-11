---
__default__: patch
---

When Sway exits right after it creates its Wayland socket, the headless display now fails with Sway's exit status and output instead of a bare socket error such as `read ECONNRESET`.
