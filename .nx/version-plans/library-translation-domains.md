---
__default__: minor
---

A component library can ship its own translations: it declares its gettext domain as `gtkx.translationDomain` in `package.json`, publishes its `po` directory and names that domain as the i18next namespace of its messages. Apps that install it compile its catalogs with their own in `gtkx dev`, `gtkx build` and `gtkx deploy`, and look its messages up in its domain.
