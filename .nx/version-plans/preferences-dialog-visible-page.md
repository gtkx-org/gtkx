---
__default__: patch
---

`AdwPreferencesDialog` no longer logs `Child name not found in AdwViewStack` when it is rendered with `visiblePageName`. GTKX passed the prop when it constructed the dialog, before its pages were added, and wrote it again once they were. It now writes `visiblePageName` only once the pages are in place, with or without `future.v3ControlledRestore`.
