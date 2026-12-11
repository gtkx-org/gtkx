---
__default__: patch
---

Queries by accessible name and label text now look for a widget's labelling widgets near it instead of walking the whole window for each one, so a `getByRole` with `name` on a page of many Adwaita rows costs time linear in the window.
