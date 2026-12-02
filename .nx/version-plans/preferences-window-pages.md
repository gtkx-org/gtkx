---
__default__: patch
---

`AdwPreferencesWindow` now adds its `AdwPreferencesPage` children as pages, as `AdwPreferencesDialog` does. They replaced the window's content instead, so the window showed only its last page, without its header bar and page switcher, development builds warned that it was given more than one visible widget, and `visiblePageName` named no page. Its `visiblePageName` is now handled like the dialog's: GTKX writes it once the page it names is placed, gives it a `defaultVisiblePageName` counterpart, and restores it under `future.v3ControlledRestore`.
