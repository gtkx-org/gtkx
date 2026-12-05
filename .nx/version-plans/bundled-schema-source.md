---
__default__: patch
---

A production build no longer sets `GSETTINGS_SCHEMA_DIR` to find its settings schemas: each schema import carries a schema source opened from the compiled schemas beside the bundle, and `SettingsProvider` looks the schema up there. A built app with a schema now starts on Bun as it does on Node and Deno. `Gio.SettingsSchemaSource.getDefault()` and `new Gio.Settings({ schemaId })` in a built app no longer find the bundled schemas; render a `SettingsProvider` and use its `ref` for calls the hooks do not cover.
