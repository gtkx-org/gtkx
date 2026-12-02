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
- `colorSchemeItems` builds the items of the dialog's Style row. Each item's `id` is a `ColorScheme`, so the row reports its selection as one.
- The module exports `schema`, which the rest of the app passes to the settings provider and hooks.

`SettingsProvider` from `@gtkx/react` wraps the application in `src/app.tsx`. It owns the schema's `Gio.Settings` instance and renders its children once the instance exists. See [The settings instance](/guide/native-state#the-settings-instance). The application element moves into `NotesApplication`, below the provider, where it reads the color scheme and sets it on the application's style manager. Ctrl+, runs the `win.preferences` action from [The preferences dialog](#the-preferences-dialog), the [GNOME HIG](https://developer.gnome.org/hig/reference/keyboard.html)'s shortcut for Preferences:

<<< @/figures/tutorial/preferences-and-theming/src/app.tsx{1,3,5,7-8,12-16,24-27,39,41-47} [src/app.tsx]

- `NotesApplication` reads `color-scheme` with `useSetting`. The hook takes the schema and a key, finds the instance in the provider above, and re-renders when the key changes. See [Reading and writing a key](/guide/native-state#reading-and-writing-a-key).
- The application creates and keeps its [`Adw.StyleManager`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/property.StyleManager.color-scheme.html), so the `styleManager` prop takes an `AdwStyleManager` element that sets props on that object instead of creating one. See [Objects a parent owns](/guide/jsx-elements#objects-a-parent-owns).
- Every Adwaita widget follows the style manager's `colorScheme`, and so do media queries in the app's own styles. See [Follow appearance preferences](/guide/css#follow-appearance-preferences).

## Read and bind settings

The window saves its size, and the navigation opens the folder the settings name:

<<< @/figures/tutorial/preferences-and-theming/src/components/window.tsx{2,7,12,21,24,26,95,105,114,117-128,133,138,141} [src/components/window.tsx]

- `NoteNavigation` reads `folder` with `useSetting`, and falls back to the default folder while the key is empty.
- The `useBindSetting` calls keep `window-width` and `window-height` in step with the window's `defaultWidth` and `defaultHeight`, which GTK updates as the window is resized. They replace the fixed 720 by 480 from [Two screens in a split view](/tutorial/the-note-editor#two-screens-in-a-split-view): the window opens at the size it had when it closed, and at 960 by 640 the first time. GNOME's [Saving and Loading Window State](https://developer.gnome.org/documentation/tutorials/save-state.html) describes the same bind. See [Binding a key to a property](/guide/native-state#binding-a-key-to-a-property).
- The `ref` stores the window in state, so the binds wait until it exists.

`NoteNavigation` now opens a folder that can change, and switches to the new one in place, so the window and the Preferences dialog stay open:

- The effect depends on `folder`. When the folder changes, its cleanup closes the old folder, which stops watching it and writes its pending edits to it, and the effect then opens the new folder.
- The open note belongs to the old folder. `FolderBoundary` shows its spinner until the store has opened the new folder, so the old folder's navigation unmounts first. The new folder gets a new error boundary and a new `NavigationContainer`, which starts at the list with no note open, and the screens never render one folder's notes under another.
- `useOpenNoteName` follows the container that holds the ref. It returns `null` once the old container unmounts, and the new container's open note once that one is ready, so Rename and Move to Trash never act on the old folder's note.

A command can outlive its folder too: a note created, renamed or moved to the trash just before a switch finishes afterwards, and Undo can come later still. The store's actions keep working on the folder they started in, and change the list only while that folder is open:

<<< @/figures/tutorial/preferences-and-theming/src/notes/notes-store.ts{24,41,43-44,179,191,195-197,211,215-217,230,233,238-249} [src/notes/notes-store.ts]

- `open` keeps the folder's abort signal in `folder`. Closing the folder aborts it, which the folder's own reads already check.
- `create`, `rename` and `trash` check the signal after their file operations, so a folder that closed meanwhile leaves the new folder's list alone. `create` and `rename` resolve to the note's name, or to `null` once their folder has closed.
- The function that `trash` returns restores the note into the folder it came from: through `create` while that folder is open, and otherwise by writing the file back, which the folder lists when it opens again.

Preferences is also the way out of a folder the app can't read. `FolderError` says so, and its button opens the dialog:

<<< @/figures/tutorial/preferences-and-theming/src/components/folder-boundary.tsx{1,9,32,34,41-47} [src/components/folder-boundary.tsx]

The button runs `win.preferences` from [The preferences dialog](#the-preferences-dialog). Choosing another folder there makes `FolderBoundary` show its spinner until the store has opened it, which replaces the error boundary along with its error. A boundary that stays mounted would need `resetKeys`, one of [`ErrorBoundary`'s props](https://github.com/bvaughn/react-error-boundary#errorboundary), to clear its error; this one is new for each folder.

The preview state moves from the window to the `preview` key, so a note opens the way the last one was shown, even after a restart. `NoteScreen` and the `preview` action read the key with `useSetting`:

<<< @/figures/tutorial/preferences-and-theming/src/components/note-screen.tsx{6,12,14,16,20} [src/components/note-screen.tsx]

<<< @/figures/tutorial/preferences-and-theming/src/components/window-actions.tsx{4,7,24-28,31,35,46,56,60,62,65,91,93-96} [src/components/window-actions.tsx]

- `onStateChange` writes the key instead of the window's state, and the toggle button follows the action as before.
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
- `ComboRow` from `@gtkx/components` renders the Style row. `selectedId` shows the key's value, and `onSelectionChanged` writes the chosen one, which the application's style manager then follows. The row takes its ID type from the items, so the ID arrives as `ColorScheme | null`, and it is `null` only for a row without items. See [DropDown](/guide/components#dropdown).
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
