---
__default__: patch
---

`useProperty` and `onNotify…` props now look up an object's type name once per type instead of asking GLib on every render.
