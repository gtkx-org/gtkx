---
__default__: patch
---

`gtkx_query_widgets` with `by: "name"` now compares accessible names in one walk of each window instead of one walk for every accessible role in it, so it no longer blocks the app many times longer than a `by: "role"` query.
