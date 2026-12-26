---
description: "Store the notes folder, color scheme, preview state and window size in GSettings and edit them in a preferences dialog."
---

# Add Preferences

Keep the notes folder, color scheme, preview state and window size in GSettings so they survive a restart, and edit the folder and color scheme in a preferences dialog.

## A settings schema

A new file, `data/dev.gtkx.Notes.gschema.xml`, declares the app's keys:

<<< @/figures/tutorial/preferences-and-theming/data/dev.gtkx.Notes.gschema.xml [data/dev.gtkx.Notes.gschema.xml]

- The schema ID is the application ID, as [Your app's schema](/guide/settings#your-app-s-schema) explains, and `gettext-domain` lets the app [translate the schema's texts](/guide/advanced-internationalization#translate-settings-schemas).
- An empty `folder` means `Notes` in the Documents folder, the default from [List the Notes](/tutorial/the-notes-folder).
- `color-scheme` is a string limited to its `<choices>`. `default` follows the system style.

`src/settings.tsx` imports the schema and describes the color scheme's choices:

<<< @/figures/tutorial/preferences-and-theming/src/settings.tsx [src/settings.tsx]

`COLOR_SCHEMES` gives each choice a label and its [`Adw.ColorScheme`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/enum.ColorScheme.html).

[`SettingsProvider`](/guide/settings#the-settings-instance) wraps the application in `src/app.tsx`. The application element moves into `NotesApplication`, below the provider, where it reads the color scheme and sets it on the application's style manager. Ctrl+, runs the `win.preferences` action from [The preferences dialog](#the-preferences-dialog), the [GNOME HIG](https://developer.gnome.org/hig/reference/keyboard.html)'s shortcut for Preferences:

<<< @/figures/tutorial/preferences-and-theming/src/app.tsx{1,3,5,7-8,12-16,24-27,39,41-45} [src/app.tsx]

- `NotesApplication` reads `color-scheme` with `useSetting`; see [Reading and writing a key](/guide/settings#reading-and-writing-a-key).
- `styleManager` takes an `AdwStyleManager` element; see [Objects a parent owns](/guide/advanced-elements#objects-a-parent-owns).

## Read and bind settings

The window saves its size, and the navigation opens the folder the settings name:

<<< @/figures/tutorial/preferences-and-theming/src/components/window.tsx{2,7,15,21,24,26,101,111,120-121,124-135,140,145,148} [src/components/window.tsx]

- `NoteNavigation` reads `folder` with `useSetting`, and falls back to the default folder while the key is empty.
- `useBindSetting` keeps the two size keys in step with the window, which opens at its last size, or its last unmaximized size if it was maximized, and at 960 by 640 the first time; see [Binding a key to a property](/guide/settings#binding-a-key-to-a-property).

When `folder` changes, the effect saves and closes the old folder and opens the new one, while the window stays open. An action finishes in the folder it started in, and changes the list only while that folder is open:

<<< @/figures/tutorial/preferences-and-theming/src/notes/notes-store.ts{23,40,42-43,211,223,227-229,243,247-249,262,265,270-281} [src/notes/notes-store.ts]

Preferences is also the way out of a folder the app can't read. `FolderError` says so, and its button opens the dialog:

<<< @/figures/tutorial/preferences-and-theming/src/components/folder-boundary.tsx{1,9,32,34,41-47} [src/components/folder-boundary.tsx]

The preview state moves from the window to the `preview` key, so a note opens the way the last one was shown, even after a restart. `NoteScreen` and the `preview` action read the key with `useSetting`:

<<< @/figures/tutorial/preferences-and-theming/src/screens/note-screen.tsx{6,12,14,16,20} [src/screens/note-screen.tsx]

<<< @/figures/tutorial/preferences-and-theming/src/components/window-actions.tsx{4,8,24-28,31,35,46,56,60,62,65,91,93-96} [src/components/window-actions.tsx]

## The preferences dialog

The `win.preferences` action shows the preferences dialog. The main menu and the shortcuts dialog list it:

<<< @/figures/tutorial/preferences-and-theming/src/components/main-menu.tsx{26-29} [src/components/main-menu.tsx]

<<< @/figures/tutorial/preferences-and-theming/src/dialogs/shortcuts.tsx{17-20} [src/dialogs/shortcuts.tsx]

The `Dialog` union gains a `preferences` kind:

<<< @/figures/tutorial/preferences-and-theming/src/dialogs/dialogs.tsx{2,10,26-28} [src/dialogs/dialogs.tsx]

`src/dialogs/preferences.tsx` holds the dialog:

<<< @/figures/tutorial/preferences-and-theming/src/dialogs/preferences.tsx [src/dialogs/preferences.tsx]

- `ComboRow` from `@gtkx/components` renders the Style row and writes the chosen value; see [DropDown](/guide/components#dropdown).
- `FolderRow` awaits the dialog's `selectFolder`; see [Awaiting async operations](/guide/calling-native-apis#awaiting-async-operations).
- Once a folder is chosen, a second button sets the key back to empty, which returns to the default folder.
- The row's subtitle shows the folder in use. `displayFolder`, a new function in `src/notes/files.ts`, writes the home folder as `~`:

<<< @/figures/tutorial/preferences-and-theming/src/notes/files.ts{25-30} [src/notes/files.ts]

## Run it

Open Preferences with Ctrl+, and choose Dark: the window turns dark at once. Choose another notes folder: the list shows that folder's notes, and Preferences stays open. Toggle the preview, resize the window and quit. The app opens again with the same style, folder, preview state and size.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-preferences-and-theming-light.png" width="720" height="480" loading="lazy" alt="The Notes window with the Preferences dialog open: an Appearance group with a Style row set to Light, and a Storage group with a Notes Folder row showing ~/Notes and a folder button." />
    <img class="result-dark" src="/figures/tutorial-preferences-and-theming-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with the Preferences dialog open: an Appearance group with a Style row set to Dark, and a Storage group with a Notes Folder row showing ~/Notes and a folder button." />
    <figcaption>Captured from <a href="#the-preferences-dialog"><code>src/dialogs/preferences.tsx</code></a> above, opened from the main menu.</figcaption>
</figure>
