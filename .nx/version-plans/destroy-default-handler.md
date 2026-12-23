---
__default__: patch
---

A default handler for a widget's `destroy` no longer keeps alive a widget that JavaScript never referenced, so the widget is disposed once.
