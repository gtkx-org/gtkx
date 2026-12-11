---
__default__: patch
---

`gtkx_query_widgets` now waits as long as its `options.timeout` asks, beyond 30 seconds, instead of failing with a request timeout.
