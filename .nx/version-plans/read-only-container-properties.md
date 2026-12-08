---
__default__: minor
---

`GObject.getProperty` and `useProperty` read the read-only `GPtrArray`, `GArray`, `GList` and `GHashTable` properties a GIR declares, such as `NM.DeviceWifi`'s `accessPoints`. Reading such a property by name alone when nothing names its element type throws an error that says so, instead of returning an opaque wrapper; pass a descriptor to `GObject.getProperty` to read it.
