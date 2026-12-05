---
__default__: minor
---

The new `future.v3SettingsSchemaSource` flag stops a production build from setting `GSETTINGS_SCHEMA_DIR`, as GTKX 3 will: the app then finds its bundled schemas only through their imports. `lookupSettingsSchema(schema)` returns the schema `SettingsProvider` uses, so code that creates `Gio.Settings` itself passes it as `settingsSchema` and works with or without the flag.
