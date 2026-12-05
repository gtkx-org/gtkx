---
__default__: minor
---

`SettingsSchemaOf` types a component that renders any key of one value type, such as a switch row for every boolean key: `useSetting` inside it reads and writes that type without a cast, and `tsc` rejects a key of another type.
