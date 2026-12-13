---
__default__: minor
---

Functions whose pointer parameters GIR leaves without a direction or a length are now bound where their C documentation says what the pointer is, such as `HarfBuzz.otLayoutTableSelectScript` and `GLib.Rand.newWithSeedArray`.
