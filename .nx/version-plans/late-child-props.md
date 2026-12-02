---
__default__: patch
---

`GtkNotebook` `page` and `AdwSidebar` `selected` now select the page or item at their position when it is rendered after the widget, or removed and added back, without `future.v3ControlledRestore` too; they used to stay on the first one. A `defaultVisiblePageName` that names a page the dialog does not hold yet, or a `defaultPage` past the notebook's last page, now waits for that page and is applied once when it arrives, unless the user picks another page first, instead of being lost, and `defaultVisiblePageName` no longer makes Adwaita log a warning for it.
