---
__default__: patch
---

Reads that can give `null` now say so in their types: properties such as `iconName` on `AdwActionRow` and their `onNotify` handlers, record fields that hold a pointer, and constructors documented to return NULL, such as `WebKit.WebViewSessionState.new`. Any other constructor now throws when its C function returns NULL. Results that are never `null`, such as `GArray` outputs, no longer include it.
