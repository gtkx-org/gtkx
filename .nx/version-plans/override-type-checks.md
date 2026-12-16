---
__default__: patch
---

The GJS-style binding overrides, such as `new GLib.Variant` and `addActionEntries`, no longer check at run time for a value the TypeScript types exclude.
