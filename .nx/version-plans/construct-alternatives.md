---
__default__: patch
---

Constructors that need one of several properties throw a `TypeError` instead of crashing when every one is missing or `null`, and their `props` type requires one, so `new Gsk.GLShader()` needs `source` or `resource` and `new Gio.ThemedIcon()` needs `name` or `names`.
