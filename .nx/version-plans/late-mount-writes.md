---
__default__: patch
---

An editing `GtkEditableLabel` now takes the keyboard focus when it mounts, and no longer takes it while it is hidden. A long `text` in a text buffer no longer freezes the window as it mounts, and a text view can mount with `buffer={null}`.
