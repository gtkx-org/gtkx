---
__default__: minor
---

The new [Upgrading to 3.0](https://gtkx.dev/guide/upgrading-to-3) guide lists every future flag and 2.x deprecation. This release deprecates `SettingsSchemaOf` for `TypedSettingsSchema`, `indentOf` for `getIndent`, `SignalBaseClass` for `SignalClass`, `CallbackMarshalError` and `ClosureMarshalError`, which nothing throws any more, and the `onNotify…` props and `notify::` signal names of write-only properties, which GObject never emits.
