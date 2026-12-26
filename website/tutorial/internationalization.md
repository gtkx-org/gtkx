---
description: "Extract the app's messages into a gettext template and add a French translation."
---

# Translate the App

Extract the messages marked since the first chapter into a gettext template, add a French translation, and check it in a test.

GTK apps are translated with [GNU gettext](https://www.gnu.org/software/gettext/manual/gettext.html): a template lists the messages, and translators fill in one [PO file](https://www.gnu.org/software/gettext/manual/html_node/PO-Files.html) per language. [Internationalization](/guide/internationalization) covers it in full.

## Extract the messages

All text except that of errors has gone through `t()` since [Create a Window](/tutorial/your-first-window), which also installed `@gtkx/i18n`. GTKX starts managing translations once such a project has a `po` folder whose `LINGUAS` file lists the locales, one per line:

```text [po/LINGUAS]
fr
```

GTKX reads the messages with the gettext tools. On Fedora, install them; other distributions have an equivalent package:

```sh
sudo dnf install gettext
```

Then run codegen:

```sh
npm run codegen
```

GTKX writes the template `po/dev.gtkx.Notes.pot`, with the `t()` messages and the [texts of the settings schema](/guide/advanced-internationalization#translate-settings-schemas), and [creates `po/fr.po`](/guide/internationalization#create-a-catalog) from it. Each entry gives the source text as `msgid` and an empty `msgstr` for the translation:

```po [po/dev.gtkx.Notes.pot]
#: src/components/main-menu.tsx:19 src/screens/notes-screen.tsx:130
msgid "New Note"
msgstr ""
```

## Add a translation

Fill in each `msgstr` in `po/fr.po`, and replace the generated header comments and `Last-Translator` with your own. Placeholders such as <span v-pre>`{{name}}`</span> stay as they are:

```po [po/fr.po]
#: src/components/window-actions.tsx:43
msgid "“{{name}}” moved to Trash"
msgstr "« {{name}} » a été mise à la corbeille"
```

The [finished app's catalog](https://github.com/gtkx-org/gtkx/blob/v2.11.0/tutorial/po/fr.po) has every French message. Run codegen again after you change a message.

## Plurals

The note count under the sidebar title is a plural message, so its entry takes one translation per plural form; see [Plurals and context](/guide/internationalization#plurals-and-context):

```po [po/fr.po]
"Plural-Forms: nplurals=2; plural=(n > 1);\n"

#: src/screens/notes-screen.tsx:101
msgid "{{count}} note"
msgid_plural "{{count}} notes"
msgstr[0] "{{count}} note"
msgstr[1] "{{count}} notes"
```

## Test the translation

gettext reads the locale when the process starts, so the French tests run in their own Vitest configuration; see [Test translations](/guide/internationalization#test-translations):

<<< @/figures/tutorial/internationalization/vitest.i18n.config.ts [vitest.i18n.config.ts]

Create the French tests:

<<< @/figures/tutorial/internationalization/tests/localization.i18n.tsx [tests/localization.i18n.tsx]

Add a script that builds and runs them, and make `npm test` run both suites:

```json{3,4} [package.json]
{
    "scripts": {
        "test": "vitest run && npm run test:i18n",
        "test:i18n": "gtkx build && vitest run --config vitest.i18n.config.ts"
    }
}
```

The French tests need the French locale: `locale -a` lists it when it is installed, and on Fedora it comes with `glibc-langpack-fr`. Run them:

```bash
npm run test:i18n
```

## Run it

Close the window, because a second start only activates the running app, then start Notes in French:

```sh
LANG=fr_FR.UTF-8 LANGUAGE=fr npm run dev
```

The sidebar, menus, dialogs and toasts are in French, and the note count follows French plural rules.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-internationalization-light.png" width="720" height="480" loading="lazy" alt="The Notes window in French: the sidebar subtitle reads 5 notes, the search entry says Rechercher dans les notes, the main menu lists Nouvelle note, Préférences, Raccourcis clavier and À propos de Notes, and the empty pane reads Aucune note sélectionnée." />
    <img class="result-dark" src="/figures/tutorial-internationalization-dark.png" width="720" height="480" loading="lazy" alt="The Notes window in French with the dark style: the sidebar subtitle reads 5 notes, the search entry says Rechercher dans les notes, the main menu lists Nouvelle note, Préférences, Raccourcis clavier and À propos de Notes, and the empty pane reads Aucune note sélectionnée." />
    <figcaption>Captured with <a href="#add-a-translation"><code>po/fr.po</code></a> above, with the main menu open.</figcaption>
</figure>
