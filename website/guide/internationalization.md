---
title: "Internationalization"
description: "Translate GTKX applications and package metadata with gettext catalogs."
---

# Internationalization

`@gtkx/i18n` connects i18next and react-i18next to GNU gettext. Your application's production `applicationId` is its gettext domain, and the catalogs in `po/` translate both the application and its desktop metadata. GTKX manages `po/` only in projects that install `@gtkx/i18n`, so an existing gettext setup, such as a Meson project's, stays untouched until then.

Install `@gtkx/i18n` with i18next and react-i18next, and GNU gettext 0.23 or later. On Fedora 44:

```bash
npm install @gtkx/i18n i18next@^27 react-i18next@^18
sudo dnf install gettext
xgettext --version
msgfmt --version
```

Codegen, development and builds run the gettext tools (`xgettext`, `msginit`, `msgmerge`, `msgfmt` and others), so they must be on `PATH`. Some distributions package them separately, such as `gettext-tools` on openSUSE.

## Create a catalog

Add `po/LINGUAS` at the project root, with one locale per line:

```text
fr
```

Write source messages with `t`:

```tsx
import { t } from "@gtkx/i18n";
import { GtkLabel } from "@gtkx/jsx/gtk";

<GtkLabel label={t("Hello, {{name}}!", { name: profile.name })} />;
```

Run codegen:

```bash
gtkx codegen
```

GTKX creates the template `po/<applicationId>.pot`, a PO file for each listed locale, and translation types.

Run codegen again after changing messages. It updates the template and merges the changes into the catalogs. Review fuzzy entries before release; removed messages remain as obsolete entries.

Every catalog gets the `Plural-Forms` header that `msginit` writes for its locale, including a catalog that lacked one, before any plural message reaches it. When `msginit` has no plural rule for a locale, such as `ar` or `zh_CN`, the header is a placeholder. Replace it before translating plural messages.

Messages come from the `src` directory, or the project root without one, and from the workspace packages the application uses from source, as described in [Workspace sources](/guide/workspaces#workspace-sources). Messages of packages installed from a registry are not extracted: such a package translates its text with [its own catalogs](#translate-a-component-library).

## Plurals and context

For a plural message, provide the singular and plural source strings through `defaultValue_one` and `defaultValue_other`:

```tsx
const label = t("{{count}} file", {
    count: files.length,
    defaultValue_one: "{{count}} file",
    defaultValue_other: "{{count}} files",
});
```

Counts must be non-negative safe integers. GTKX extraction requires both source forms and rejects i18next options that cannot be represented by this gettext entry, such as ordinal plurals and zero-specific defaults. Write both options out even when the English forms read the same, as in <span v-pre>`{{count}} installed`</span>: the message still gets a plural entry, and languages such as Italian translate it with two forms.

A `Trans` component takes the same options through `tOptions`, with the count in its `count` prop:

```tsx
<Trans
    i18nKey="{{count}} selected"
    count={selected.length}
    tOptions={{
        defaultValue_one: "{{count}} selected",
        defaultValue_other: "{{count}} selected",
    }}
/>
```

Use `context` when the same source text has different meanings:

```tsx
const command = t("Open", { context: "menu command" });
```

A missing contextual entry falls back to the ordinary message. A missing message uses its source text or `defaultValue`.

## Comments for translators

A comment that starts with `Translators:` right before a message reaches translators as an extracted comment (`#.`) in the template and in every catalog, as xgettext's `--add-comments=Translators:` does for Meson projects:

```tsx
// Translators: {{index}} is the number of the new recording.
const name = t("Recording {{index}}", { index });

<AdwAboutDialog
    // Translators: Replace this with your names, one per line.
    translatorCredits={t("translator-credits")}
/>;
```

The comment must come right before the call: it belongs to the next `t` call or `Trans` element when only whitespace and other comments come between them, so code such as `setTitle(` on a line of its own detaches it. Before an element in JSX children, write it as `{/* Translators: ... */}`; a comment goes only to the first message after it, and a message used in several places collects the comment from each place.

## Use translations in components

Import `useTranslation` and `Trans` from `@gtkx/i18n`, not `react-i18next`. Importing `@gtkx/i18n` configures the gettext backend, and extraction does not follow `react-i18next` imports: their messages never reach the catalogs, and the generated declarations then reject their keys.

<<< @/figures/guide/internationalization-greeting.tsx [src/greeting.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-internationalization-greeting-light.png" width="360" height="200" loading="lazy" alt="A window titled Greeting showing Hello, Ada!" />
    <img class="result-dark" src="/figures/guide-internationalization-greeting-dark.png" width="360" height="200" loading="lazy" alt="A window titled Greeting showing Hello, Ada!" />
    <figcaption>Captured from the sample above with <code>name</code> set to Ada, in the source language.</figcaption>
</figure>

<figure class="result">
    <img class="result-light" src="/figures/guide-internationalization-greeting-fr-light.png" width="360" height="200" loading="lazy" alt="A window titled Greeting showing Bonjour, Ada !" />
    <img class="result-dark" src="/figures/guide-internationalization-greeting-fr-dark.png" width="360" height="200" loading="lazy" alt="A window titled Greeting showing Bonjour, Ada !" />
    <figcaption>The same component under a French locale, with a catalog that translates the message as <code v-pre>Bonjour, {{name}} !</code>.</figcaption>
</figure>

See [react-i18next's documentation](https://react.i18next.com/latest/usetranslation-hook) for its React APIs and [i18next's formatting guide](https://www.i18next.com/translation-function/formatting) for interpolation and formatting. GTKX supplies the catalog integration: the default namespace uses the application's domain, and the namespace of a [component library's domain](#translate-a-component-library) uses that library's catalogs.

## Keep messages extractable

Use ESM and the original names `t`, `useTranslation`, `Trans`, or `TransWithoutContext`, imported from `@gtkx/i18n`. Keys, explicit `i18nKey` props, `context` and the `defaultValue` options must be string literals. A key without a default text can also be an expression typed as a union of string literals, such as `t(TITLES[code])` with `const TITLES = { open: "Open", closed: "Closed" } as const`: extraction adds every message of the union. Pass options as an inline object literal, without spreads or `as const`, and write `Trans` props out rather than spreading them: `t("Open", options)` fails extraction. A `Trans` component can derive its source from static children when `i18nKey` is omitted.

Extraction rejects aliases and member calls such as `i18n.t(...)`. CommonJS, tagged templates, and ICU MessageFormat are not extraction forms.

Extraction follows `t` from its import or from a `useTranslation()` call in the same module. A `t` received in any other way, such as a function parameter, a prop, `withTranslation`, or the `Translation` render prop, is not extracted, and the generated declarations then reject its keys. Helpers outside components can import `t` from `@gtkx/i18n` instead, since gettext uses one language for the whole process.

Generated declarations under `node_modules/.gtkx` extend the upstream translation types. They check message keys and contexts, and the interpolation values of an options object. As in i18next, they do not require the options object itself or a plural message's `count`: <span v-pre>`t("Hello, {{name}}!")`</span> compiles and renders the placeholder unchanged. Run codegen after adding messages; do not edit the declarations.

## Develop and build

Saving source files updates the template and translation types before Fast Refresh without modifying PO files. Run codegen or a build to merge source changes into those files. A test run updates the translation types and leaves `po/` as it is. Saving a PO file or `LINGUAS` restarts the application because gettext caches catalogs for the lifetime of the process. A broken PO file keeps the application running until you save a fixed one, and the terminal names the file.

A GNOME-style development profile gives the development build its own application ID, so it can run beside the installed app:

```ts [gtkx.config.ts]
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.Tasks",
    $development: { applicationId: "com.example.Tasks.Devel" },
});
```

The gettext domain stays the production ID: `gtkx dev` registers `com.example.Tasks.Devel` but keeps using `po/com.example.Tasks.pot` and the same catalogs as tests, builds, and packages. A separate configuration selected with `--config` is a different project setup, so an application ID it changes also names its own template and domain.

`gtkx build` compiles the catalogs into `dist/locale` beside the bundle.

Select the process locale before launch:

```bash
LANG=fr_FR.UTF-8 LANGUAGE=fr gtkx dev
```

## Language and formats

An application takes its language and formats from the environment it starts in. The first variable that is set decides:

| What                      | Variables                                   |
| ------------------------- | ------------------------------------------- |
| Messages                  | `LANGUAGE`, `LC_ALL`, `LC_MESSAGES`, `LANG` |
| Text direction            | `LC_ALL`, `LC_CTYPE`, `LANG`                |
| `Intl` and formats in `t` | `LC_ALL`, `LC_MESSAGES`, `LANG`             |
| Dates in GTK's widgets    | `LC_ALL`, `LC_TIME`, `LANG`                 |
| Numbers in GTK's widgets  | `LC_ALL`, `LC_NUMERIC`, `LANG`              |

The locale must be installed: `locale -a` lists it. Without it, messages stay in the source language and text runs left to right, while `Intl` and formats in `t` still switch.

### Let the user choose a language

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

[`relaunch()`](/guide/application-lifecycle#starting-the-app-again) keeps the environment. When the setting changes, clear both variables before calling it, so that `system` returns to the desktop's language:

```ts [src/apply-language.ts]
import { relaunch } from "@gtkx/react";

export const applyLanguage = (): void => {
    delete process.env.LANGUAGE;
    delete process.env.LC_ALL;
    relaunch();
};
```

`LC_ALL` also replaces the user's formats. To keep them, use `LC_MESSAGES` and `LC_CTYPE` in its place.

### Follow the user's formats

The Formats setting in GNOME's Region & Language panel sets variables such as `LC_TIME` and `LC_NUMERIC`. GTK's widgets follow it, while `Intl` and `t` follow the language of the messages: with English text and Italian formats, a spin button shows `1,25` and the label beside it `1.25`. To follow the setting everywhere, read the locales from the variables:

```ts [src/formats.ts]
const { LANG, LC_ALL, LC_NUMERIC, LC_TIME } = process.env;

const formatLocale = (name = ""): string | undefined => /^[a-z]+(?:_[A-Z]+)?/.exec(name)?.[0].replace("_", "-");

export const dateLocale = formatLocale(LC_ALL || LC_TIME || LANG);
export const numberLocale = formatLocale(LC_ALL || LC_NUMERIC || LANG);
```

Pass them to `Intl`, and to `t` as its `locale` option. The `lng` option would also change the language of the message, which then loses its translation:

```tsx
<GtkLabel label={dueDate.toLocaleDateString(dateLocale)} />
<GtkLabel label={t("{{size, number}} GB free", { size, locale: numberLocale })} />
```

## Test translations

The [Vitest plugin](/guide/testing) does not compile catalogs, so tests render source text whatever the locale. To check translations, run those tests in their own configuration: gettext reads the locale when the process starts, so the configuration sets it for its workers, and `localeDir` points the plugin at catalogs that `gtkx build` compiled:

```ts [vitest.i18n.config.ts]
import gtkx from "@gtkx/cli/vitest-plugin";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const localeDir = resolve(import.meta.dirname, "dist/locale");

export default defineConfig({
    plugins: [gtkx({ localeDir })],
    test: {
        include: ["tests/**/*.i18n.tsx"],
        env: {
            LANG: "fr_FR.UTF-8",
            LANGUAGE: "fr",
            LC_ALL: "fr_FR.UTF-8",
        },
    },
});
```

Name those test files so the main configuration's `include` pattern skips them, as `*.i18n.tsx` does for `tests/**/*.test.{ts,tsx}`, and build before running them:

```bash
gtkx build && vitest run --config vitest.i18n.config.ts
```

The locale must be installed: `locale -a` lists it. French comes with `glibc-langpack-fr` on Fedora and with `language-pack-fr` on Ubuntu.

### Test several locales

To test more than one locale, give each a [Vitest project](https://vitest.dev/guide/projects) in the main configuration, instead of a configuration file of its own. This one runs the Arabic and German tests, each in its locale, beside the app's other tests:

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
vitest run --project app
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

In the library, `po/` works as in an application: `gtkx codegen` writes the template `po/example-charts.pot` and updates the catalogs `po/LINGUAS` lists. Name the domain as the namespace of every message, because in an application the default namespace is the application's domain:

```tsx
const { t } = useTranslation("example-charts");

<GtkLabel label={t("No data")} />;
```

Outside a component, pass the namespace as an option: `t("No data", { ns: "example-charts" })`.

An application that installs the library, from a registry or from its workspace, compiles the library's catalogs with its own in `gtkx dev`, `gtkx build` and `gtkx deploy`, as the domain `<applicationId>.example-charts`, so the packages of two applications never install the same catalog file. The application needs its own `po/` for that, and its catalogs leave out the messages of the library's namespace. When two packages declare the same domain, or a package declares the application's own, GTKX warns and leaves the later package's catalogs out.

GLib translates only into a language the application has a catalog for. A message the library has no translation for shows its source text.

To test the library's translations, compile its catalogs and give the directory to the [Vitest plugin](#test-translations) as `localeDir`:

```bash
mkdir -p tests/locale/fr/LC_MESSAGES
msgfmt --output-file tests/locale/fr/LC_MESSAGES/example-charts.mo po/fr.po
```

## Text direction

GTK chooses the default text direction from the application's locale. Use `textDirection` when the content of a widget needs an explicit direction, such as a left-to-right animation or technical value. It applies to that widget alone, not to its children:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";

<GtkLabel textDirection={Gtk.TextDirection.LTR}>192.0.2.1</GtkLabel>;
```

## Translate settings schemas

Codegen, development, and builds also extract the `<summary>` and `<description>` of every [GSettings schema](/guide/settings#your-app-s-schema) your application imports, as a Meson project does by listing the schema in `po/POTFILES.in`. xgettext reads them with the ITS rules GLib installs with its development files (`glib2-devel` on Fedora), so a `<!-- Translators: -->` comment before an element reaches translators as well.

GLib translates the schema text shown by tools such as `gsettings describe` and dconf Editor from the domain named by the schema list's `gettext-domain` attribute. Set it to your production `applicationId`, the application's gettext domain:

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

Without `gettext-domain`, those tools show the source text.

## Translate package metadata

A normal `gtkx deploy` refreshes the catalog with application and metadata messages, then compiles and packages the translations. The same PO files supply desktop-entry names, AppStream text, and MIME descriptions.

[`gtkx deploy --skip-build`](/guide/cli#gtkx-deploy) packages the existing build and recompiles existing catalogs without updating PO files. Every locale in `LINGUAS` must already have a catalog.

See [Deploying](/guide/deploying) for the packaging workflow.
