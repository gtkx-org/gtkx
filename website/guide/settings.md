---
title: "Settings"
description: "Store preferences with GSettings: compile a schema, provide its settings instance, and read, write and bind its keys."
---

# Settings

The [GSettings reference](https://docs.gtk.org/gio/class.Settings.html) covers schemas and their native storage; GTKX compiles your schema, types its keys, and provides hooks to read, write and bind them.

## Your app's schema

Write the schema in a `.gschema.xml` file, usually `data/<application ID>.gschema.xml` with the application ID as the schema ID:

<<< @/figures/guide/settings/data/com.example.Notes.gschema.xml [data/com.example.Notes.gschema.xml]

Import the file without a query wherever a hook needs it. GTKX compiles and bundles the schema, and codegen writes its types beside it as `com.example.Notes.gschema.d.xml.ts`, which TypeScript reads with `allowArbitraryExtensions`; the scaffold's `tsconfig.json` enables it, and its `.gitignore` leaves out `*.d.xml.ts`. The import's default export describes the file's first schema, and every schema in the file is also a named export (`com_example_Notes` here). The hooks use that description to check key names and value types:

```ts
import schema from "../data/com.example.Notes.gschema.xml";
```

GTKX installs schemas by file name, so the schema files your app or its tests load under one name must be identical, including [copies in workspace packages](/guide/workspaces#workspace-sources); otherwise `gtkx dev`, `gtkx build` or Vitest stops with an error naming both.

A schema without a `path` attribute is relocatable: its import has an `at(path)` method, and each path keeps its own values. Pass what `at` returns wherever a schema is expected.

[Translate settings schemas](/guide/internationalization#translate-settings-schemas) covers the schema text, and [Test data and settings](/guide/testing#test-data-and-settings) how tests start from the defaults.

## The settings instance

`SettingsProvider` creates the `Gio.Settings` instance of a schema and owns it. Wrap the windows inside the application element in it:

```tsx [src/app.tsx]
import { AdwApplication } from "@gtkx/jsx/adw";
import { SettingsProvider } from "@gtkx/react";
import schema from "../data/com.example.Notes.gschema.xml";
import { Window } from "./components/window.js";

export const App = () => (
    <AdwApplication applicationId="com.example.Notes">
        <SettingsProvider schema={schema}>
            <Window />
        </SettingsProvider>
    </AdwApplication>
);
```

`useSetting` and `useBindSetting` find the instance by the schema they are given, and throw when no provider for that schema is rendered above them. If your app reads several schemas, or several paths of a relocatable one, nest a provider for each. The provider's [`backend`](/reference/@gtkx/react/index/type-aliases/SettingsProviderProps#backend) prop keeps the values somewhere else, such as in a file the user names.

## Reading and writing a key

`useSetting(schema, key)` returns the key's value and a setter, and re-renders when the value changes, including from another instance or `gsettings set`:

<<< @/figures/guide/settings/src/components/dark-style-row.tsx [src/components/dark-style-row.tsx]

`scheme` is `"default" | "light" | "dark"`, from the key's `<choices>`, which the schema's [`values`](/reference/@gtkx/react/index/type-aliases/SettingsSchema) also lists at runtime, as its `ranges` lists the bounds of each `<range>`. A key the schema does not declare fails `tsc`, and so does a value of the wrong type.

Like a `useState` setter, the setter also takes a function of the stored value, such as `(tags) => [...tags, "ideas"]`. Use one when the new value depends on the old, because a handler may write to the key more than once before the next render.

## Binding a key to a property

`useBindSetting` keeps a key and an object's property in step, both ways by default, with no React state between them. Use it for values the widget owns, such as a window's size:

```tsx
import type * as Adw from "@gtkx/gi/adw";
import { AdwApplicationWindow } from "@gtkx/jsx/adw";
import { quit, useBindSetting } from "@gtkx/react";
import { useState } from "react";
import schema from "../../data/com.example.Notes.gschema.xml";

export const Window = () => {
    const [window, setWindow] = useState<Adw.ApplicationWindow | null>(null);
    useBindSetting({
        schema,
        key: "window-width",
        object: window,
        property: "defaultWidth",
    });

    return (
        <AdwApplicationWindow
            ref={setWindow}
            title="Notes"
            onCloseRequest={quit}
        />
    );
};
```

## Settings outside components

Code outside a component, such as a timer that refreshes data or a [command without a display](/guide/application-lifecycle#commands-without-a-display), uses `readSetting` and `writeSetting` from `@gtkx/react/settings`. They check key names and value types as the hooks do, need no provider, and importing them opens no display. A component that reads the key re-renders when it changes:

<<< @/figures/guide/settings/src/toggle-dark-style.ts [src/toggle-dark-style.ts]

A write may reach the disk after the call returns, so a command that ends right after it calls [`Gio.Settings.sync()`](https://docs.gtk.org/gio/type_func.Settings.sync.html) first.

## Saving on confirmation

A row that uses `useSetting` saves each change as the user makes it. For a dialog that saves only when the user confirms, render a second `SettingsProvider` inside the dialog and put its instance in [delay-apply mode](https://docs.gtk.org/gio/method.Settings.delay.html) from its `ref`. The components inside it, such as the `DarkStyleRow` above, then read and write that instance, which keeps their changes until `apply()` saves them, while the rest of the app keeps showing the saved values:

<<< @/figures/guide/settings/src/dialogs/appearance-dialog.tsx [src/dialogs/appearance-dialog.tsx]

Cancel needs no call: the dialog's instance, and the changes it holds, go when the dialog closes.

## System schemas

Schema imports type the schemas the project ships, and the installed schemas [`settingsSchemas`](/reference/@gtkx/config/index/type-aliases/Config#settingsschemas) lists, which you import as `gsettings:<id>`. To read a schema installed on the system, such as `org.gnome.desktop.interface` for the desktop's fonts and color scheme, describe the keys the app uses in an object that satisfies `SettingsSchema`:

<<< @/figures/guide/native-state-system-appearance.tsx [src/components/system-appearance.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-native-state-system-appearance-light.png" width="420" height="260" loading="lazy" alt="A window titled Appearance with a System group of two rows: Monospace font, showing the desktop's font name, and Dark style, showing whether the desktop prefers it." />
    <img class="result-dark" src="/figures/guide-native-state-system-appearance-dark.png" width="420" height="260" loading="lazy" alt="A window titled Appearance with a System group of two rows: Monospace font, showing the desktop's font name, and Dark style, showing whether the desktop prefers it." />
    <figcaption>Captured from the sample above, with its rows inside an <code>AdwPreferencesGroup</code>. The subtitles are the values of the two desktop keys.</figcaption>
</figure>

Copy each type in `keys` from the installed `.gschema.xml` under `/usr/share/glib-2.0/schemas`, and the numbers in `values` from the `.enums.xml` file that declares the enum, here `org.gnome.desktop.enums.xml`. Keep `as const satisfies SettingsSchema` so the hooks see literal types: `font` is a `string`, `scheme` is `0 | 1 | 2`, and a key the object does not list fails `tsc`.

GTKX does not bundle or compile a system schema; the app reads the copy installed on the user's machine. TypeScript cannot check the object against that copy. As in GJS, creating the instance throws when the schema is not installed, and reading a key the installed schema does not declare throws, so an [error boundary](/guide/error-handling#react-error-boundaries) can handle a missing package or a misspelled name.
