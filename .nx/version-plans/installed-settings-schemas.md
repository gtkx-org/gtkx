---
__default__: minor
---

`settingsSchemas` in `gtkx.config.ts` names GSettings schemas installed on the system, such as `org.gnome.desktop.interface`, and codegen types them from the installed schema files. Import one as `gsettings:<id>` to get the same typed description a project schema import gives, with the key kinds and enum numbers GLib uses, instead of an object written by hand.
