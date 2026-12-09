---
__default__: minor
---

`settingsSchemas` in `gtkx.config.ts` names GSettings schemas installed on the system, such as `org.gnome.desktop.interface`. Import one as `gsettings:<id>` to get the typed description that a project schema import gives. `useSetting` and `useBindSetting` accept a relocatable schema's import without `at(path)` and use the nearest `SettingsProvider` for its id, and `SettingsSchemaOf` types a component that renders any key of one value type.

The `useSetting` setter keeps its identity across renders, so an effect that lists it no longer writes the key after every render, and it accepts whatever `GLib.Variant` packs for the key's type. `useBindSetting` throws when GSettings cannot bind the key to the property, and `tsc` rejects such a key when it knows the property's type. Codegen types only the schema files that your sources and tests import, so import a schema where you use it. A test fixture that shares its file name with another imported schema must be identical to it. On Bun, a built app now finds its imported schemas.
