---
__default__: patch
---

The setter that `useSetting` returns takes whatever `GLib.Variant` packs for the key's type, such as any `Uint8Array` for an `ay` key or a safe integer `number` for an `x` key, while the value it reads keeps its unpacked type.
