---
description: "Create notes and open dialogs from menus and keyboard shortcuts with GIO actions."
---

# Add Menus and Shortcuts

Add New Note, Keyboard Shortcuts and About as GIO actions, move the preview toggle onto one, and run them from header bar buttons, a main menu and keyboard shortcuts.

## Window actions

A command that a menu item, a button and a key all run is a GIO action: a named command that each of them activates by its name. Declaring it once keeps them in step, so disabling the action greys out its menu item and button and stops its key. `src/components/window-actions.tsx` declares the window's actions as `GSimpleAction` elements:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/window-actions.tsx [src/components/window-actions.tsx]

- The window takes these elements in its `actions` prop, and each becomes an action named `win.` followed by its `name`, such as `win.new-note`. See [Declaring actions](/guide/actions#declaring-actions).
- The New Note action is always enabled. While the folder loads, `FolderBoundary` shows its spinner in place of the header bar with the New Note button and the main menu, and Ctrl+N waits for the folder, since `create` waits for its read before writing. If the folder can't be read, `create` fails with the read's error, which the toast shows.
- Preview is a stateful action. Its state is a boolean `GLib.Variant` made from the window's `preview` state, and `onChangeState` stores the value it is asked to change to. Activating a boolean action that has no `onActivate` requests the opposite state, so the action toggles without one. See [Parameters and state](/guide/actions#parameters-and-state).
- Keyboard Shortcuts and About pass the dialog to show to `onShowDialog`. [Mount the dialogs](#mount-the-dialogs) renders it.
- `useNoteCommands` holds the note commands that actions run, so far New Note. A command that fails shows its error in a toast. `useMarkup: false` shows the message as plain text, since an error message can contain characters such as `<` and `&` that markup would misread.

New Note writes an empty `Untitled.md` and opens it. `createNote`, in `src/notes/files.ts`, tries `Untitled`, then `Untitled 2`, `Untitled 3` and so on:

<<< @/figures/tutorial/actions-menus-shortcuts/src/notes/files.ts{70-91,93} [src/notes/files.ts]

- The `wx` [flag](https://nodejs.org/api/fs.html#file-system-flags) makes `writeFile` fail with `EEXIST` when the file already exists instead of replacing it, so a new note never overwrites another, even one that another program created a moment before. Checking for the file and then writing it would leave a gap for that to happen.
- `isTaken` recognizes that error and moves on to the next name. Any other error, such as a folder the app can't write to, ends the loop and reaches the toast.

The store's `create` action adds the note to the list at once and tells the saver about the file:

<<< @/figures/tutorial/actions-menus-shortcuts/src/notes/note-saver.ts{45-48} [src/notes/note-saver.ts]

<<< @/figures/tutorial/actions-menus-shortcuts/src/notes/notes-store.ts{4,17,81-91} [src/notes/notes-store.ts]

- `create` waits for `read` first, so a note created while the folder loads can't be missed by the read and the watcher that starts after it.
- Writing the file fires the folder watcher from [Watch the folder](/tutorial/saving-and-watching#watch-the-folder). `remember` records the text as the app's own write, so the watcher skips the event, as it skips the saver's own saves.
- `create` returns the name it used, which can differ from the one it was given.

An action runs outside any screen, so it has no screen's `navigation` prop to open the note with. `src/navigation.ts` creates a navigation container ref, which the window passes to `NavigationContainer` below, and `openNote` navigates through it:

<<< @/figures/tutorial/actions-menus-shortcuts/src/navigation.ts{1-5,14-15,29-33} [src/navigation.ts]

See React Navigation's [Navigation ref](https://reactnavigation.org/docs/navigation-ref).

## Menus

The main menu sits at the end of the sidebar's header bar. `GMenu` describes it as data, and each item names the action it runs:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/main-menu.tsx [src/components/main-menu.tsx]

- `section` groups items between separators. Keyboard Shortcuts and About Notes go in the last group, and Quit stays out of the menu, as the [GNOME HIG](https://developer.gnome.org/hig/patterns/controls/menus.html) asks of a primary menu.
- `primary` makes F10 open the menu.
- An item whose action is disabled is greyed out. See [Menus](/guide/actions#menus).

The window moves from `src/app.tsx` into `src/components/window.tsx`, and its sidebar header gains a New Note button, the note count and the main menu:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/window.tsx{29,49,67-75,82-88,105-106,116-122,127-130} [src/components/window.tsx]

- `WindowActions` calls `useToast`, so it must render inside `ToastProvider`. It is a prop of the window, so the provider now wraps the window instead of sitting inside it. `Window` creates the toast overlay's ref for `ToastProvider`, and `NotesWindow` renders the overlay with it. The store needs no provider, so `WindowActions` reads it like the screens do.
- `NavigationContainer` takes `navigationRef`, which `openNote` navigates through.
- The Notes screen's options fill its header bar: `headerTitle` replaces the plain title with `NotesTitle`, `headerStart` adds the New Note button, and `headerEnd` holds the main menu. See [Headers](/guide/navigation#headers).
- Both header buttons run actions through `actionName`, and follow them: the toggle button shows the preview action's state. The toggle no longer sets `preview` with `active` and `onNotifyActive`. Clicking it activates `win.preview`, which toggles the state as Ctrl+Shift+P does. See [Buttons](/guide/actions#buttons).
- The tooltips name each button's key, since a header bar button has nowhere else to show it.
- `NotesWindow` keeps the `preview` state, which `WindowActions` and `NoteNavigation` share, and the `dialog` state for [Mount the dialogs](#mount-the-dialogs).

`NotesTitle`, in `src/components/notes-screen.tsx`, shows the note count under the title, and the empty folder's status page gets a New Note button:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/notes-screen.tsx{5,8,94-105,126-133,210} [src/components/notes-screen.tsx]

- [`AdwWindowTitle`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.WindowTitle.html) shows a title with a subtitle under it. `NotesTitle` reads the count with `useNotes`, so the header waits for the folder with the rest of the window.
- `NotesTitle` selects only the number of notes, so it re-renders when a note is added or removed, not on every edit.
- `t()` receives the singular and the plural source strings in `defaultValue_one` and `defaultValue_other`, and `count` picks one. [Translate the App](/tutorial/internationalization) translates both. See [Plurals and context](/guide/internationalization#plurals-and-context).
- The `pill` and `suggested-action` [style classes](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/style-classes.html#pill) give the status page's button its rounded, accent-colored look.

## Keyboard shortcuts

`actionAccels` on the application element binds keys to actions by their prefixed names. The application element declares `quit` in its own `actions` prop, so its name is `app.quit`. `src/app.tsx` now holds only the application element:

<<< @/figures/tutorial/actions-menus-shortcuts/src/app.tsx{1-2,4,8-23} [src/app.tsx]

- Ctrl+N, Ctrl+? and Ctrl+Q are the [standard GNOME keys](https://developer.gnome.org/hig/reference/keyboard.html) for New, Keyboard Shortcuts and Quit. `<Control>question` is GTK's name for Ctrl+?.
- A key for a `win.` action works in every window that has the action. Menus read the same table and show each key beside its item. See [Keyboard accelerators](/guide/actions#keyboard-accelerators).
- `quit()` from `@gtkx/react` ends the app, as closing the window does.

`src/components/shortcuts.tsx` lists the keys in an `AdwShortcutsDialog`:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/shortcuts.tsx [src/components/shortcuts.tsx]

- An item with an `actionName` shows that action's keys from `actionAccels`, so changing a key in `src/app.tsx` updates the dialog too.
- Ctrl+F belongs to no action: the `FocusShortcut` controller from [Focus search with Ctrl+F](/tutorial/search-in-a-worker#focus-search-with-ctrl-f) handles it. Its item names the keys with `accelerator`.
- The items describe shortcuts and don't register them. See [The shortcuts dialog](/guide/actions#the-shortcuts-dialog).

## Mount the dialogs

Which dialog is open is React state. `NotesWindow` keeps a `dialog` value that the Keyboard Shortcuts and About actions set, and `src/components/dialogs.tsx` renders the matching dialog:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/dialogs.tsx [src/components/dialogs.tsx]

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/about.tsx [src/components/about.tsx]

- A dialog presents itself over the window when it mounts and closes when it unmounts. Its close button and Escape call `onClosed`, which sets `dialog` back to `none`. Without `onClosed` the dialog would stay open. See [Dialogs](/guide/modals-and-portals#dialogs).
- `Dialog` is a union keyed by `kind`, so a dialog can carry data: [Rename, Trash, and Undo](/tutorial/trash-and-toasts) adds one that carries the name of the note to rename.
- The about dialog's name, description and credits go through `t()`; the developer name and copyright stay as written. [`AdwAboutDialog`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.AboutDialog.html) lists its other properties, and [About dialog metadata](/guide/modals-and-portals#about-dialog-metadata) covers its credit and legal sections.

## Run it

Press Ctrl+N. An Untitled note opens in the editor, and the sidebar title counts one more note. Open the main menu: New Note and Keyboard Shortcuts show their keys. Ctrl+Shift+P switches to the preview and back, and the eye button follows. Ctrl+? opens the shortcuts dialog, and Ctrl+Q quits.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-actions-menus-shortcuts-light.png" width="720" height="480" loading="lazy" alt="The Notes window with an empty Untitled note open and listed first in the sidebar, the sidebar title reading 6 notes, and the main menu open with New Note (Ctrl+N), Keyboard Shortcuts (Ctrl+?) and About Notes." />
    <img class="result-dark" src="/figures/tutorial-actions-menus-shortcuts-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with an empty Untitled note open and listed first in the sidebar, the sidebar title reading 6 notes, and the main menu open with New Note (Ctrl+N), Keyboard Shortcuts (Ctrl+?) and About Notes." />
    <figcaption>Captured from <a href="#menus"><code>src/components/window.tsx</code></a> above, after Ctrl+N and with the main menu open.</figcaption>
</figure>
