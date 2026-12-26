---
title: "Settings"
description: "Store preferences with GSettings: compile a schema, provide its settings instance, and read, write and bind its keys. Keep passwords in the keyring."
---

# Settings

The [GSettings reference](https://docs.gtk.org/gio/class.Settings.html) covers schemas and their native storage; GTKX compiles your schema, types its keys, and provides hooks to read, write and bind them.

## Your app's schema

Write the schema in a `.gschema.xml` file, usually `data/<application ID>.gschema.xml` with the application ID as the schema ID:

<<< @/figures/guide/settings/data/com.example.Notes.gschema.xml [data/com.example.Notes.gschema.xml]

Import the file without a query wherever a hook needs it. GTKX compiles and bundles the schema, and codegen writes its types beside it, so the hooks check key names and values against it. The import's default export is the file's first schema, and every schema in the file is also a named export, such as `com_example_Notes` here:

```ts
import schema from "../data/com.example.Notes.gschema.xml";
```

[Translate settings schemas](/guide/advanced-internationalization#translate-settings-schemas) covers the schema text, and [Test data and settings](/guide/testing#test-data-and-settings) how tests start from the defaults.

## The settings instance

[`SettingsProvider`](/reference/@gtkx/react/index/functions/SettingsProvider) creates the `Gio.Settings` instance of a schema and owns it. Wrap the windows inside the application element in it:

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

<span id="saving-on-confirmation"></span>The provider's [`ref`](/reference/@gtkx/react/index/type-aliases/SettingsProviderProps#ref) receives the instance, for example to hold changes back until the user confirms a dialog, or to return a key to its default with [`reset`](https://docs.gtk.org/gio/method.Settings.reset.html).

## Reading and writing a key

[`useSetting(schema, key)`](/reference/@gtkx/react/index/functions/useSetting) returns the key's value and a setter, and re-renders when the value changes, including from another instance or `gsettings set`:

<<< @/figures/guide/settings/src/components/dark-style-row.tsx [src/components/dark-style-row.tsx]

`scheme` is `"default" | "light" | "dark"`, from the key's `<choices>`.

## Binding a key to a property

[`useBindSetting`](/reference/@gtkx/react/index/functions/useBindSetting) keeps a key and an object's property in step, both ways by default, with no React state between them. Use it for values the widget owns, such as a window's size:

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

Code outside a component, such as a timer that refreshes data or a [command without a display](/guide/command-line#commands-without-a-display), uses [`readSetting`](/reference/@gtkx/react/settings/functions/readSetting) and [`writeSetting`](/reference/@gtkx/react/settings/functions/writeSetting) from `@gtkx/react/settings`. They check key names and value types as the hooks do, need no provider, and importing them opens no display:

<<< @/figures/guide/settings/src/toggle-dark-style.ts [src/toggle-dark-style.ts]

## Passwords and tokens

Settings are not encrypted. Keep a password or an access token in the user's keyring instead, through [libsecret](https://gnome.pages.gitlab.gnome.org/libsecret/). Install its development package, `libsecret-devel` on Fedora, `libsecret-1-dev` on Debian and Ubuntu or `libsecret` on Arch Linux, and add it to `gtkx.config.ts`:

```ts [gtkx.config.ts]
export default defineConfig({
    applicationId: "com.example.Notes",
    libraries: ["Secret-1"],
});
```

A schema declares the attributes that identify a secret, here the account that a token belongs to:

```ts [src/token.ts]
import * as Secret from "@gtkx/gi/secret";

const schema = new Secret.Schema(
    "com.example.Notes.Token",
    Secret.SchemaFlags.NONE,
    new Map([["account", Secret.SchemaAttributeType.STRING]]),
);

export const saveToken = (account: string, token: string) =>
    Secret.passwordStore(
        schema,
        new Map([["account", account]]),
        Secret.COLLECTION_DEFAULT,
        `Notes token for ${account}`,
        token,
    );

export const loadToken = (account: string) =>
    Secret.passwordLookup(schema, new Map([["account", account]]));

export const deleteToken = (account: string) =>
    Secret.passwordClear(schema, new Map([["account", account]]));
```

`loadToken` resolves to `null` when the keyring has no token for the account. Each call rejects when the desktop has no keyring.

## System schemas

To read a schema installed on the system, such as `org.gnome.desktop.interface` for the desktop's fonts and color scheme, list its id in [`settingsSchemas`](/reference/@gtkx/config/index/type-aliases/Config#settingsschemas) and import it as `gsettings:<id>`. Codegen reads the schema from the machine that builds the app. If that machine lacks it, describe the keys the app uses in an object that satisfies `SettingsSchema`:

<<< @/figures/guide/native-state-system-appearance.tsx [src/components/system-appearance.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-native-state-system-appearance-light.png" width="420" height="260" loading="lazy" alt="A window titled Appearance with a System group of two rows: Monospace font, showing the desktop's font name, and Dark style, showing whether the desktop prefers it." />
    <img class="result-dark" src="/figures/guide-native-state-system-appearance-dark.png" width="420" height="260" loading="lazy" alt="A window titled Appearance with a System group of two rows: Monospace font, showing the desktop's font name, and Dark style, showing whether the desktop prefers it." />
    <figcaption>Captured from the sample above, with its rows inside an <code>AdwPreferencesGroup</code>. The subtitles are the values of the two desktop keys.</figcaption>
</figure>

[`SettingsSchema`](/reference/@gtkx/react/index/type-aliases/SettingsSchema) says where to find the types and values of an installed schema. Keep `as const satisfies SettingsSchema`, so that the hooks see literal types.

The app reads the schema installed on the user's machine. The provider throws when that machine lacks the schema, so wrap it in an [error boundary](/guide/error-handling#react-error-boundaries) if the app can run without it.

In a Flatpak, the keys of a system schema have their defaults instead of the desktop's values. Read the desktop's style and fonts from the properties of [`Adw.StyleManager`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.StyleManager.html) there, such as `dark` and `monospaceFontName`, with [`useProperty`](/guide/native-state#following-a-property).
