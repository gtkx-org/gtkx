# @gtkx/i18n

Gettext localization for GTK apps through react-i18next.

Translate React content with `useTranslation` and `Trans`. Codegen, `gtkx dev` and builds extract messages into gettext catalogs, and `gtkx dev` and builds compile them, so the gettext tools must be on `PATH`. At startup, the app loads the catalog for the current locale.

In an existing GTKX app:

```sh
npm install @gtkx/i18n i18next@^27 react-i18next@^18
```

[Guide](https://gtkx.dev/guide/internationalization) · [API reference](https://gtkx.dev/reference/@gtkx/i18n/) · [GTKX](https://gtkx.dev)

GTKX requires Linux, Node.js, and the [native prerequisites](https://gtkx.dev/guide/getting-started#what-you-need).

[MPL-2.0](https://github.com/gtkx-org/gtkx/blob/main/LICENSE).
