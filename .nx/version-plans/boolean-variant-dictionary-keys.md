---
__default__: patch
---

TypeScript now rejects a key other than `"true"` or `"false"` in an object that `new GLib.Variant` packs into a dictionary with boolean keys.
