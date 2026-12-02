---
__default__: patch
---

`AdwPreferencesDialog` now shows the page `visiblePageName` names when that page is rendered after the dialog, or removed and added back, with or without `future.v3ControlledRestore`. GTKX used to write the prop only when the dialog was created or the prop changed, so without the flag the dialog kept showing its first page, and it wrote names no page had yet, which made Adwaita log a warning. It now writes `visiblePageName` when the page it names is placed, and never while no page has that name.
