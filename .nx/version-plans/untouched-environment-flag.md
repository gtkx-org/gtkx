---
__default__: minor
---

The new `future.v3UntouchedEnvironment` flag stops a production build from setting `GSETTINGS_SCHEMA_DIR` and `XDG_DATA_DIRS`, as GTKX 3 will: the app then finds its bundled schemas only through their imports, its icons through the search path its application element adds, and its fonts through the files its `?font` imports add to Pango's font map. `lookupSettingsSchema(schema)` returns the schema `SettingsProvider` uses, so code that creates `Gio.Settings` itself passes it as `settingsSchema` and works with or without the flag.
