---
title: "Internationalization"
description: "Translate GTKX applications and package metadata with gettext catalogs."
---

# Internationalization

`@gtkx/i18n` connects i18next and react-i18next to GNU gettext. Your application's production `applicationId` is its gettext domain, and the catalogs in `po/` translate both the application and its desktop metadata.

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

Messages come from the `src` directory and from the [workspace packages](/guide/workspaces#workspace-sources) the app uses from source.

## Plurals and context

For a plural message, provide the singular and plural source strings through `defaultValue_one` and `defaultValue_other`:

```tsx
const label = t("{{count}} file", {
    count: files.length,
    defaultValue_one: "{{count}} file",
    defaultValue_other: "{{count}} files",
});
```

A `Trans` component takes the same options through `tOptions`, with the count in its `count` prop.

If a build stops with `invalid nplurals value` after you translate a plural message, [the catalog lacks its plural rule](/guide/troubleshooting#a-build-stops-with-invalid-nplurals-value).

Use `context` when the same source text has different meanings:

```tsx
const command = t("Open", { context: "menu command" });
```

A missing contextual entry falls back to the ordinary message. A missing message uses its source text or `defaultValue`.

## Comments for translators

A comment that starts with `Translators:` right before a message reaches translators as an extracted comment (`#.`) in the template and in every catalog:

```tsx
// Translators: {{index}} is the number of the new recording.
const name = t("Recording {{index}}", { index });

<AdwAboutDialog
    // Translators: Replace this with your names, one per line.
    translatorCredits={t("translator-credits")}
/>;
```

The comment must come right before the call. Before an element in JSX children, write it as `{/* Translators: ... */}`.

## Use translations in components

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

See [react-i18next's documentation](https://react.i18next.com/latest/usetranslation-hook) for its React APIs and [i18next's formatting guide](https://www.i18next.com/translation-function/formatting) for interpolation and formatting.

## Keep messages extractable

Import `t`, `useTranslation` and `Trans` from `@gtkx/i18n` under their own names. Messages that go through any other import, such as `react-i18next`, never reach the catalogs. A key is a string literal or, without a default text, an expression typed as a union of string literals, such as `t(TITLES[code])` with `const TITLES = { open: "Open", closed: "Closed" } as const`: extraction adds every message of the union.

Extraction follows `t` from its import or from a `useTranslation()` call in the same module. A `t` received in any other way, such as a prop, is not extracted.

Run codegen after adding messages: the generated declarations check keys, contexts and interpolation values.

## Develop and build

Saving a source file updates the template and the translation types, but not the PO files; codegen or a build merges the changes into them. Saving a PO file restarts the app, because gettext keeps the catalogs it has loaded. `gtkx build` compiles the catalogs into `dist/locale` beside the bundle.

To see a translation, choose the locale before the app starts:

```bash
LANG=fr_FR.UTF-8 LANGUAGE=fr gtkx dev
```

The locale must be installed: `locale -a` lists it.

<span id="language-and-formats"></span><span id="text-direction"></span>[Language and formats](/guide/advanced-internationalization#language-and-formats) lists the variables that choose the language, the text direction and the formats. <span id="let-the-user-choose-a-language"></span><span id="follow-the-user-s-formats"></span>An app can also [let the user choose a language](/guide/advanced-internationalization#let-the-user-choose-a-language) and [follow the user's formats](/guide/advanced-internationalization#follow-the-user-s-formats).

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

French comes with `glibc-langpack-fr` on Fedora and with `language-pack-fr` on Ubuntu.

<span id="test-several-locales"></span>To test more than one locale, see [Test several locales](/guide/advanced-internationalization#test-several-locales). <span id="translate-a-component-library"></span>A component library ships and tests [catalogs of its own](/guide/advanced-internationalization#translate-a-component-library).

## Translate package metadata

A normal `gtkx deploy` refreshes the catalog with application and metadata messages, then compiles and packages the translations. The same PO files supply desktop-entry names, AppStream text, and MIME descriptions.

<span id="translate-settings-schemas"></span>The template also holds the `<summary>` and `<description>` of the app's settings schemas; [Translate settings schemas](/guide/advanced-internationalization#translate-settings-schemas) shows how to make their translations appear.

See [Deploying](/guide/deploying) for the packaging workflow.
