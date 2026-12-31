---
__default__: minor
---

Functions that take over their bytes, arrays of `GLib.Bytes`, `GLib.Bytes` properties and variants now take a `Uint8Array`, also from another `node:vm` context, and `@gtkx/gl` takes a `Float16Array`. `future.v3WiderPropTypes` adds `Uint8Array` to the types of `GLib.Bytes` props.
