---
title: "Advanced Internationalization"
description: "Let the user choose a language, follow their formats, and translate settings schemas and component libraries."
---

# Advanced Internationalization

These recipes extend [Internationalization](/guide/internationalization) for apps with a language setting, users whose formats differ from their language, settings schemas with translated texts, tests in several locales, and component libraries with their own catalogs.

## Language and formats

An application takes its language and formats from the environment it starts in. The first variable that is set decides:

| What                      | Variables                                   |
| ------------------------- | ------------------------------------------- |
| Messages                  | `LANGUAGE`, `LC_ALL`, `LC_MESSAGES`, `LANG` |
| Text direction            | `LC_ALL`, `LC_CTYPE`, `LANG`                |
| `Intl` and formats in `t` | `LC_ALL`, `LC_MESSAGES`, `LANG`             |
| Dates in GTK's widgets    | `LC_ALL`, `LC_TIME`, `LANG`                 |
| Numbers in GTK's widgets  | `LC_ALL`, `LC_NUMERIC`, `LANG`              |

Messages ignore `LANGUAGE` in the `C` and `C.UTF-8` locales, which containers often use.

The locale must be installed: `locale -a` lists it. Without it, messages stay in the source language and text runs left to right, while `Intl` and formats in `t` still switch.

## Let the user choose a language

Node.js and GTK read the locale when the process starts, and changing i18next's language does not change gettext's. An app with a language setting therefore starts again in the chosen language. Store the choice in a [GSettings key](/guide/settings#your-app-s-schema), here `language` with the choices `system`, `ar` and `fr`, and compare it with the environment before the first render:

```tsx [src/index.tsx]
import { createRoot, relaunch } from "@gtkx/react";
import { readSetting } from "@gtkx/react/settings";
import schema from "../data/com.example.Tasks.gschema.xml";
import { App } from "./app.js";

const LOCALES = { ar: "ar_EG.UTF-8", fr: "fr_FR.UTF-8" };
const language = readSetting(schema, "language");

if (language === "system" || process.env.LC_ALL === LOCALES[language]) {
    createRoot().render(<App />);
} else {
    process.env.LANGUAGE = language;
    process.env.LC_ALL = LOCALES[language];
    relaunch();
}
```

[`relaunch()`](/reference/@gtkx/react/index/functions/relaunch) keeps the environment but not `--gapplication-service`, so an app that [starts at login](/guide/application-lifecycle#starting-at-login) without its windows opens them once it relaunches. When the setting changes, clear both variables before calling it, so that `system` returns to the desktop's language:

```ts [src/apply-language.ts]
import { relaunch } from "@gtkx/react";

export const applyLanguage = (): void => {
    delete process.env.LANGUAGE;
    delete process.env.LC_ALL;
    relaunch();
};
```

`LC_ALL` also replaces the user's formats. To keep them, use `LC_MESSAGES` and `LC_CTYPE` in its place.

## Follow the user's formats

The Formats setting in GNOME's Region & Language panel sets variables such as `LC_TIME` and `LC_NUMERIC`. GTK's widgets follow it, while `Intl` and `t` follow the language of the messages: with English text and Italian formats, a spin button shows `1,25` and the label beside it `1.25`. To follow the setting everywhere, read the locales from the variables:

```ts [src/formats.ts]
const { LANG, LC_ALL, LC_NUMERIC, LC_TIME } = process.env;

const formatLocale = (name = ""): string | undefined =>
    /^[a-z]+(?:_[A-Z]+)?/.exec(name)?.[0].replace("_", "-");

export const dateLocale = formatLocale(LC_ALL || LC_TIME || LANG);
export const numberLocale = formatLocale(LC_ALL || LC_NUMERIC || LANG);
```

Pass them to `Intl`, and to `t` as its `locale` option. The `lng` option would also change the language of the message, which then loses its translation:

```tsx
<GtkLabel label={dueDate.toLocaleDateString(dateLocale)} />
<GtkLabel
    label={t("{{size, number}} GB free", { size, locale: numberLocale })}
/>
```

## Translate settings schemas

Tools such as `gsettings describe` and dconf Editor show the `<summary>` and `<description>` of the keys in your app's [settings schema](/guide/settings#your-app-s-schema). Codegen extracts these texts into the catalogs, which needs GLib's development files (`glib2-devel` on Fedora). To show the translations, set the schema list's `gettext-domain` to your production `applicationId`:

```xml [data/com.example.Tasks.gschema.xml]
<schemalist gettext-domain="com.example.Tasks">
    <schema id="com.example.Tasks" path="/com/example/Tasks/">
        <key name="show-completed" type="b">
            <default>true</default>
            <summary>Show completed tasks</summary>
        </key>
    </schema>
</schemalist>
```

## Test several locales

To [test translations](/guide/internationalization#test-translations) into more than one language, give each locale a [Vitest project](https://vitest.dev/guide/projects) in the main configuration, instead of a configuration file of its own. This one runs the Arabic and German tests, each in its locale, beside the app's other tests:

```ts [vitest.config.ts]
import gtkx from "@gtkx/cli/vitest-plugin";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const localeDir = resolve(import.meta.dirname, "dist/locale");
const locales = { ar: "ar_EG.UTF-8", de: "de_DE.UTF-8" };

export default defineConfig({
    test: {
        projects: [
            {
                plugins: [gtkx()],
                test: { name: "app", include: ["tests/**/*.test.{ts,tsx}"] },
            },
            ...Object.entries(locales).map(([language, locale]) => ({
                plugins: [gtkx({ localeDir })],
                test: {
                    name: language,
                    include: [`tests/**/*.${language}.i18n.tsx`],
                    env: { LANG: locale, LANGUAGE: language, LC_ALL: locale },
                },
            })),
        ],
    },
});
```

`gtkx build && vitest run` then runs every project, and `--project` picks some of them. The app's own tests need no build:

```bash
npx vitest run --project app
```

## Translate a component library

A [component library](/guide/workspaces#component-libraries) translates its own text with its own catalogs. Declare its gettext domain in `package.json`, publish its `po` directory, and list `@gtkx/i18n` as a peer dependency:

```json [package.json]
{
    "name": "example-charts",
    "files": ["dist", "po"],
    "gtkx": { "translationDomain": "example-charts" },
    "peerDependencies": { "@gtkx/i18n": "^2.2.0" }
}
```

In the library, `po/` works as in an application: `gtkx codegen` writes the template `po/example-charts.pot` and updates the catalogs that `po/LINGUAS` lists. Name the domain as the namespace of every message, because in an application the default namespace is the application's domain:

```tsx
const { t } = useTranslation("example-charts");

<GtkLabel label={t("No data")} />;
```

Outside a component, pass the namespace as an option: `t("No data", { ns: "example-charts" })`.

An application that installs the library compiles the library's catalogs with its own, in `gtkx dev`, `gtkx build` and `gtkx deploy`. It needs a `po/` directory of its own for that, and it shows the library's translations only in the languages that its own `po/LINGUAS` lists. A message that the library has not translated shows its source text.

To test the library's translations, compile its catalogs and give the directory to the [Vitest plugin](/guide/internationalization#test-translations) as `localeDir`:

```bash
mkdir -p tests/locale/fr/LC_MESSAGES
msgfmt --output-file tests/locale/fr/LC_MESSAGES/example-charts.mo po/fr.po
```
