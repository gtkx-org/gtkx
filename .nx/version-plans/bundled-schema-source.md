---
__default__: patch
---

Each settings schema import in a production build carries a schema source opened from the compiled schemas beside the bundle, and `SettingsProvider` looks the schema up there, so a built app with a `SettingsProvider` now starts on Bun as it does on Node and Deno. The build still sets `GSETTINGS_SCHEMA_DIR`, so code that creates `Gio.Settings` by schema id keeps working where it did.
