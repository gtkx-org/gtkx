---
__default__: patch
---

`gtkx_query_widgets` now keeps retrying for as long as `options.timeout` asks, instead of always giving up after one second.
