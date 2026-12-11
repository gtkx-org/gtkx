---
__default__: patch
---

When Sway or the D-Bus session bus exits right after it creates its socket, the headless display now fails with that process's exit status and output instead of a bare socket error such as `read ECONNRESET`.
