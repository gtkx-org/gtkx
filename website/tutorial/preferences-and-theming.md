---
description: "Store the notes folder, color scheme, preview state and window size in GSettings and edit them in a preferences dialog."
---

# Add Preferences

Keep the notes folder, color scheme, preview state and window size in GSettings so they survive a restart, and edit the folder and color scheme in a preferences dialog.

## A settings schema

GSettings stores each preference under a key, and a schema declares each key's type and default. A new file, `data/dev.gtkx.Notes.gschema.xml`, declares the app's keys:

<<< @/figures/tutorial/preferences-and-theming/data/dev.gtkx.Notes.gschema.xml [data/dev.gtkx.Notes.gschema.xml]

- The schema ID is the application ID, and `path` is the same ID written as a path. See [Your app's schema](/guide/native-state#your-app-s-schema).
- An empty `folder` means `Notes` in the Documents folder, the default from [List the Notes](/tutorial/the-notes-folder).
- `color-scheme` is a string limited to its `<choices>`. `default` follows the system style.
- `gettext-domain` names the catalog that translates the summaries and descriptions. See [Translate settings schemas](/guide/internationalization#translate-settings-schemas).

A module that imports the schema is enough for GTKX to compile it and type its keys. `src/settings.tsx` imports it and describes the color scheme's choices:

<<< @/figures/tutorial/preferences-and-theming/src/settings.tsx [src/settings.tsx]

- `schema.values["color-scheme"]` lists the key's choices, so `ColorScheme` is `"default" | "light" | "dark"`.
- `COLOR_SCHEMES` gives each choice a label and its [`Adw.ColorScheme`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/enum.ColorScheme.html). As a `Record<ColorScheme, …>`, it fails to typecheck if the schema gains a choice without an entry. Each label is a function, so `t` translates it when the dialog renders.
- `colorSchemeItems` builds the items of the dialog's Style row, and `toColorScheme` turns the row's selected ID back into a choice, or `undefined` for any other string.
- The module exports `schema`, which the rest of the app passes to the settings provider and hooks.

`SettingsProvider` from `@gtkx/react` wraps the window in `src/app.tsx`. It owns the schema's `Gio.Settings` instance and renders its children once the instance exists. See [The settings instance](/guide/native-state#the-settings-instance). Ctrl+, runs the `win.preferences` action from [The preferences dialog](#the-preferences-dialog), the [GNOME HIG](https://developer.gnome.org/hig/reference/keyboard.html)'s shortcut for Preferences:

<<< @/figures/tutorial/preferences-and-theming/src/app.tsx{3,5,17-20,29-31} [src/app.tsx]

## Read and bind settings

The window reads the color scheme and saves its size, and the navigation opens the folder the settings name:

<<< @/figures/tutorial/preferences-and-theming/src/components/window.tsx{2,11,22,38,40,58,73-74,106,116,129,133-144,148,154,158,169,172-176} [src/components/window.tsx]

- `Window` reads `color-scheme`, and `NoteNavigation` reads `folder`, with `useSetting`. The hook takes the schema and a key, finds the instance in the provider above, and re-renders when the key changes. See [Reading and writing a key](/guide/native-state#reading-and-writing-a-key).
- The effect in `Window` applies the color scheme with [`Adw.StyleManager`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/property.StyleManager.color-scheme.html). Every Adwaita widget follows it, and so do media queries in the app's own styles. See [Follow appearance preferences](/guide/css#follow-appearance-preferences).
- The `useBindSetting` calls keep `window-width` and `window-height` in step with the window's `defaultWidth` and `defaultHeight`, which GTK updates as the window is resized. They replace the fixed 720 by 480 from [Two screens in a split view](/tutorial/the-note-editor#two-screens-in-a-split-view): the window opens at the size it had when it closed, and at 960 by 640 the first time. GNOME's [Saving and Loading Window State](https://developer.gnome.org/documentation/tutorials/save-state.html) describes the same bind. See [Binding a key to a property](/guide/native-state#binding-a-key-to-a-property).
- The `ref` stores the window in state, so the binds wait until it exists.
- `Dialogs` receives `showError` from `useNoteCommands`, for the folder errors in [The preferences dialog](#the-preferences-dialog).

`NoteNavigation` now opens a folder that can change, and switches to the new one in place, so the window and the Preferences dialog stay open:

- The effect depends on `folder`. When the folder changes, its cleanup closes the old folder, which stops watching it and writes its pending edits to it, and the effect then opens the new folder.
- The open note belongs to the old folder. `FolderBoundary` shows its spinner until the store has opened the new folder, so the old folder's navigation unmounts first. The new folder gets a new error boundary and a new `NavigationContainer`, which starts at the list with no note open, and the screens never render one folder's notes under another.
- A new container doesn't call `onStateChange` for its first state, so `onReady` reports the open note too. Otherwise `openName` would keep the old folder's note, and Rename and Move to Trash would act on it.

A command can outlive its folder too: a note created, renamed or moved to the trash just before a switch finishes afterwards, and Undo can come later still. The store's actions keep working on the folder they started in, and change the list only while that folder is open:

<<< @/figures/tutorial/preferences-and-theming/src/notes/notes-store.ts{24,40,42-43,155,167,171-173,187,191-193,206,209,214-225} [src/notes/notes-store.ts]

- `open` keeps the folder's abort signal in `folder`. Closing the folder aborts it, which the folder's own reads already check.
- `create`, `rename` and `trash` check the signal after their file operations, so a folder that closed meanwhile leaves the new folder's list alone. `create` and `rename` resolve to the note's name, or to `null` once their folder has closed.
- The function that `trash` returns restores the note into the folder it came from: through `create` while that folder is open, and otherwise by writing the file back, which the folder lists when it opens again.

Preferences is also the way out of a folder the app can't read. `FolderError` says so, and its button opens the dialog:

<<< @/figures/tutorial/preferences-and-theming/src/components/folder-boundary.tsx{1,9,32,34,41-47} [src/components/folder-boundary.tsx]

The button runs `win.preferences` from [The preferences dialog](#the-preferences-dialog). Choosing another folder there makes `FolderBoundary` show its spinner until the store has opened it, which replaces the error boundary along with its error. A boundary that stays mounted would need `resetKeys`, one of [`ErrorBoundary`'s props](https://github.com/bvaughn/react-error-boundary#errorboundary), to clear its error; this one is new for each folder.

The preview state moves from the window to the `preview` key, so a note opens the way the last one was shown, even after a restart. `NoteScreen` and the `preview` action read the key with `useSetting`:

<<< @/figures/tutorial/preferences-and-theming/src/components/note-screen.tsx{6,12,14,16,20} [src/components/note-screen.tsx]

<<< @/figures/tutorial/preferences-and-theming/src/components/window-actions.tsx{5,8,25-29,32,36,47,57,66,68,96,100-103} [src/components/window-actions.tsx]

- `onChangeState` writes the key instead of the window's state, and the toggle button follows the action as before.
- With no state left to pass down, `NoteScreen` becomes the screen's `component` instead of a render callback, which keeps the optimizations that React Navigation [drops for render callbacks](https://reactnavigation.org/docs/hello-react-navigation/#passing-additional-data).
- `useNoteCommands` returns `showError` along with the commands.
- `openIfShown` opens a note only when the action resolved to its name, so a command that finished after a folder switch doesn't open a note in the folder that replaced it.

## The preferences dialog

The `win.preferences` action shows the preferences dialog. The main menu and the shortcuts dialog list it:

<<< @/figures/tutorial/preferences-and-theming/src/components/main-menu.tsx{26-29} [src/components/main-menu.tsx]

<<< @/figures/tutorial/preferences-and-theming/src/components/shortcuts.tsx{17-20} [src/components/shortcuts.tsx]

The `Dialog` union gains a `preferences` kind:

<<< @/figures/tutorial/preferences-and-theming/src/components/dialogs.tsx{2,10,26-28} [src/components/dialogs.tsx]

`src/components/preferences.tsx` holds the dialog:

<<< @/figures/tutorial/preferences-and-theming/src/components/preferences.tsx [src/components/preferences.tsx]

- [`AdwPreferencesDialog`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.PreferencesDialog.html) holds pages of grouped rows. Notes has one page, with an Appearance group and a Storage group. `onClosed` clears the dialog state, as for the other dialogs. See [Dialogs](/guide/modals-and-portals#dialogs).
- `ComboRow` from `@gtkx/components` renders the Style row. `selectedId` shows the key's value, and `onSelectionChanged` writes the chosen one, which the window's effect then applies. The ID arrives as `string | null`, and `toColorScheme` checks it against the schema's choices without a cast. See [DropDown](/guide/components#dropdown).
- `FolderRow` keeps a `GtkFileDialog` in state through a portal and awaits its `selectFolder`, as [Awaiting async operations](/guide/async-operations#awaiting-async-operations) shows. `useParentWindow` returns the Notes window, so the file dialog opens over it. See [Finding the parent window](/guide/modals-and-portals#finding-the-parent-window).
- Closing the file dialog rejects with `Gtk.DialogError.DISMISSED`, which `isDismissal` ignores. `FolderRow` shows any other failure itself, with the `showError` toast from `useNoteCommands`, so no callback has to pass through the window and `Dialogs`. A folder without a local path, for which `getPath` returns `null`, is ignored.
- Once a folder is chosen, a second button sets the key back to empty, which returns to the default folder.
- The row's subtitle shows the folder in use. `displayFolder`, a new function in `src/notes/files.ts`, writes the home folder as `~`:

<<< @/figures/tutorial/preferences-and-theming/src/notes/files.ts{25-30,149} [src/notes/files.ts]

## Run it

Open Preferences with Ctrl+, and choose Dark: the window turns dark at once. Choose another notes folder: the list shows that folder's notes, and Preferences stays open. Toggle the preview, resize the window and quit. The app opens again with the same style, folder, preview state and size.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-preferences-and-theming-light.png" width="720" height="480" loading="lazy" alt="The Notes window with the Preferences dialog open: an Appearance group with a Style row set to Light, and a Storage group with a Notes Folder row showing ~/Notes and a folder button." />
    <img class="result-dark" src="/figures/tutorial-preferences-and-theming-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with the Preferences dialog open: an Appearance group with a Style row set to Dark, and a Storage group with a Notes Folder row showing ~/Notes and a folder button." />
    <figcaption>Captured from <a href="#the-preferences-dialog"><code>src/components/preferences.tsx</code></a> above, opened from the main menu.</figcaption>
</figure>
