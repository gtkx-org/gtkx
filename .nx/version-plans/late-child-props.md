---
__default__: patch
---

`GtkNotebook` `page`, `AdwSidebar` `selected` and `AdwPreferencesDialog` `visiblePageName` now select the page or item they name when it is rendered after the widget, or removed and added back; they used to stay on the first one. GTKX wrote these props only when the widget was created or the prop changed. It now also writes them when that page or item is placed, and never writes a `visiblePageName` that no page has yet, so `AdwPreferencesDialog` no longer logs `Child name not found in AdwViewStack` when it is rendered with one.
