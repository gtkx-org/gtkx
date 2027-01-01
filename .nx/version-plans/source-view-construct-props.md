---
__default__: minor
---

A `GtkSourceMark` without a `category` throws a `TypeError` instead of ending the app. So do GtkSourceView's file loader, file saver, region and search context without a property they need, and `future.v3RequiredConstructProps` makes the types require them.
