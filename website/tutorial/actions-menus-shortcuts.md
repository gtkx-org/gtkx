---
description: "Create notes and open dialogs from menus and keyboard shortcuts with GIO actions."
---

# Add Menus and Shortcuts

Add New Note, Keyboard Shortcuts and About as GIO actions, move the preview toggle onto one, and run them from header bar buttons, a main menu and keyboard shortcuts.

## Window actions

`src/components/window-actions.tsx` declares the window's actions as elements, `GSimpleAction` for a plain command and `StatefulAction` for the preview toggle:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/window-actions.tsx [src/components/window-actions.tsx]

- The window takes these in its `actions` prop, so their names start with `win.`; see [Declaring actions](/guide/actions#declaring-actions).
- `StatefulAction` holds the window's `preview` state; see [Parameters and state](/guide/actions#parameters-and-state).
- Keyboard Shortcuts and About pass the dialog to show to `onShowDialog`. [Mount the dialogs](#mount-the-dialogs) renders it.
- `useNoteCommands` holds the note commands that actions run, so far New Note. A command that fails shows its error in a toast.

New Note writes an empty `Untitled.md` and opens it. `createNote`, in `src/notes/files.ts`, tries `Untitled`, then `Untitled 2`, `Untitled 3` and so on:

<<< @/figures/tutorial/actions-menus-shortcuts/src/notes/files.ts{2,77-97} [src/notes/files.ts]

The `wx` [flag](https://nodejs.org/api/fs.html#file-system-flags) makes `writeFile` fail when the file exists, so a new note never overwrites another; `createNote` then tries the next name.

The store's `create` action adds the note to the list at once and returns the name it used. It records the text in `saved`, so the watcher from [Watch the folder](/tutorial/saving-and-watching#watch-the-folder) skips the write as it skips the app's own saves:

<<< @/figures/tutorial/actions-menus-shortcuts/src/notes/notes-store.ts{7-13,37,181-191} [src/notes/notes-store.ts]

`src/navigation.ts` creates a navigation container ref, which the window passes to `NavigationContainer` below, and `openNote` navigates through it; see React Navigation's [Navigation ref](https://reactnavigation.org/docs/navigation-ref):

<<< @/figures/tutorial/actions-menus-shortcuts/src/navigation.ts{1-5,14-15,29-31} [src/navigation.ts]

## Menus

The main menu sits at the end of the sidebar's header bar. `GMenu` describes it as data, and each item names the action it runs:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/main-menu.tsx [src/components/main-menu.tsx]

Keyboard Shortcuts and About Notes go in the last group, and Quit stays out of the menu, as the [GNOME HIG](https://developer.gnome.org/hig/patterns/controls/menus.html) asks of a primary menu. `primary` opens it with F10.

The window moves from `src/app.tsx` into `src/components/window.tsx`, and the Notes screen's [header options](/guide/navigation#headers) add a New Note button, the note count and the main menu to the sidebar's header bar:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/window.tsx{18,66,84-92,99-105,118-119,122,130-136,141-144,146} [src/components/window.tsx]

- `WindowActions` calls `useToast`, so `ToastProvider` now wraps the window.
- Both header buttons run actions through `actionName`; see [Buttons](/guide/actions#buttons).
- `Window` keeps the `preview` state, which `WindowActions` and `NoteNavigation` share, and the `dialog` state for [Mount the dialogs](#mount-the-dialogs).

`NotesTitle`, in `src/screens/notes-screen.tsx`, shows the note count under the title with an [`AdwWindowTitle`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.WindowTitle.html), and the empty folder's status page gets a New Note button:

<<< @/figures/tutorial/actions-menus-shortcuts/src/screens/notes-screen.tsx{5-6,35-45,61-68} [src/screens/notes-screen.tsx]

## Keyboard shortcuts

`actionAccels` on the application element [binds keys to actions](/guide/actions#keyboard-accelerators) by their prefixed names. The application element declares `quit` in its own `actions` prop, so its name is `app.quit`. `src/app.tsx` now holds only the application element:

<<< @/figures/tutorial/actions-menus-shortcuts/src/app.tsx{1-2,4,6-24} [src/app.tsx]

Ctrl+N, Ctrl+? and Ctrl+Q are the [standard GNOME keys](https://developer.gnome.org/hig/reference/keyboard.html) for New, Keyboard Shortcuts and Quit. `<Control>question` is GTK's name for Ctrl+?.

`src/dialogs/shortcuts.tsx` lists the keys in an `AdwShortcutsDialog`:

<<< @/figures/tutorial/actions-menus-shortcuts/src/dialogs/shortcuts.tsx [src/dialogs/shortcuts.tsx]

An item with an `actionName` shows the keys from `actionAccels`; see [The shortcuts dialog](/guide/actions#the-shortcuts-dialog).

## Mount the dialogs

Which dialog is open is React state. `Window` keeps a `dialog` value that the Keyboard Shortcuts and About actions set, and `src/dialogs/dialogs.tsx` renders the matching dialog:

<<< @/figures/tutorial/actions-menus-shortcuts/src/dialogs/dialogs.tsx [src/dialogs/dialogs.tsx]

<<< @/figures/tutorial/actions-menus-shortcuts/src/dialogs/about.tsx [src/dialogs/about.tsx]

- `onClosed` sets `dialog` back to `none` when the user closes the dialog; see [Dialogs](/guide/modals-and-portals#dialogs).
- [About dialog metadata](/guide/modals-and-portals#about-dialog-metadata) covers the credit and legal sections.

## Run it

Press Ctrl+N. An Untitled note opens in the editor, and the sidebar title counts one more note. Open the main menu: New Note and Keyboard Shortcuts show their keys. Ctrl+Shift+P switches to the preview and back, and the eye button follows. Ctrl+? opens the shortcuts dialog, and Ctrl+Q quits.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-actions-menus-shortcuts-light.png" width="720" height="480" loading="lazy" alt="The Notes window with an empty Untitled note open and listed first in the sidebar, the sidebar title reading 6 notes, and the main menu open with New Note (Ctrl+N), Keyboard Shortcuts (Ctrl+?) and About Notes." />
    <img class="result-dark" src="/figures/tutorial-actions-menus-shortcuts-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with an empty Untitled note open and listed first in the sidebar, the sidebar title reading 6 notes, and the main menu open with New Note (Ctrl+N), Keyboard Shortcuts (Ctrl+?) and About Notes." />
    <figcaption>Captured from <a href="#menus"><code>src/components/window.tsx</code></a> above, after Ctrl+N and with the main menu open.</figcaption>
</figure>

This ends Build Notes: Notes creates, edits, saves and previews notes. Later chapters are optional.
