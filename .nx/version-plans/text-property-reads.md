---
__default__: patch
---

Queries, error messages and text matchers now read a widget's `label`, `text` and `title` properties instead of calling any method with those names, so a failed text query next to a `VteTerminal` no longer logs a VTE critical.
