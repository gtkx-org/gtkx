---
description: "Create notes and open dialogs from menus and keyboard shortcuts with GIO actions."
---

# Add Menus and Shortcuts

Add New Note, Keyboard Shortcuts and About as GIO actions, move the preview toggle onto one, and run them from header bar buttons, a main menu and keyboard shortcuts.

## Window actions

`src/components/window-actions.tsx` declares the window's actions as elements, `GSimpleAction` for a plain command and `StatefulAction` for the preview toggle:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/window-actions.tsx [src/components/window-actions.tsx]

- The window takes these elements in its `actions` prop, and each becomes an action named `win.` followed by its `name`, such as `win.new-note`. See [Declaring actions](/guide/actions#declaring-actions).
- Preview is a stateful action. `StatefulAction` from `@gtkx/components` takes the window's `preview` state as a plain boolean, and `onStateChange` stores the value the action is asked to change to. Activating a boolean action without a parameter requests the opposite state, so the action toggles without an `onActivate`. See [Parameters and state](/guide/actions#parameters-and-state).
- Keyboard Shortcuts and About pass the dialog to show to `onShowDialog`. [Mount the dialogs](#mount-the-dialogs) renders it.
- `useNoteCommands` holds the note commands that actions run, so far New Note. A command that fails shows its error in a toast.

New Note writes an empty `Untitled.md` and opens it. `createNote`, in `src/notes/files.ts`, tries `Untitled`, then `Untitled 2`, `Untitled 3` and so on:

<<< @/figures/tutorial/actions-menus-shortcuts/src/notes/files.ts{2,77-97} [src/notes/files.ts]

- The `wx` [flag](https://nodejs.org/api/fs.html#file-system-flags) makes `writeFile` fail with `EEXIST` when the file already exists instead of replacing it, so a new note never overwrites another, even one that another program created a moment before.
- `isTaken` recognizes that error and moves on to the next name. Any other error, such as a folder the app can't write to, ends the loop and reaches the toast.

The store's `create` action adds the note to the list at once and returns the name it used. It records the text in `saved`, so the watcher from [Watch the folder](/tutorial/saving-and-watching#watch-the-folder) skips the write as it skips the app's own saves:

<<< @/figures/tutorial/actions-menus-shortcuts/src/notes/notes-store.ts{7-13,37,173-183} [src/notes/notes-store.ts]

`src/navigation.ts` creates a navigation container ref, which the window passes to `NavigationContainer` below, and `openNote` navigates through it; see React Navigation's [Navigation ref](https://reactnavigation.org/docs/navigation-ref):

<<< @/figures/tutorial/actions-menus-shortcuts/src/navigation.ts{1-5,14-15,29-31} [src/navigation.ts]

## Menus

The main menu sits at the end of the sidebar's header bar. `GMenu` describes it as data, and each item names the action it runs:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/main-menu.tsx [src/components/main-menu.tsx]

- `section` groups items between separators. Keyboard Shortcuts and About Notes go in the last group, and Quit stays out of the menu, as the [GNOME HIG](https://developer.gnome.org/hig/patterns/controls/menus.html) asks of a primary menu.
- `primary` makes F10 open the menu, and an item whose action is disabled is greyed out. See [Menus](/guide/actions#menus).

The window moves from `src/app.tsx` into `src/components/window.tsx`, and its sidebar header gains a New Note button, the note count and the main menu:

<<< @/figures/tutorial/actions-menus-shortcuts/src/components/window.tsx{18,66,84-92,99-105,118-119,122,130-136,141-144,146} [src/components/window.tsx]

- `WindowActions` calls `useToast`, so it must render inside `ToastProvider`. It is a prop of the window, so the provider now wraps the window instead of sitting inside it, and `ToastOverlay` stays around the navigator.
- The Notes screen's options fill its header bar: `headerTitle` replaces the plain title with `NotesTitle`, `headerStart` adds the New Note button, and `headerEnd` holds the main menu. See [Headers](/guide/navigation#headers).
- Both header buttons run actions through `actionName`, and follow them: the toggle button shows the preview action's state. Clicking it activates `win.preview`, which toggles the state as Ctrl+Shift+P does. See [Buttons](/guide/actions#buttons).
- `Window` keeps the `preview` state, which `WindowActions` and `NoteNavigation` share, and the `dialog` state for [Mount the dialogs](#mount-the-dialogs).

`NotesTitle`, in `src/screens/notes-screen.tsx`, shows the note count under the title, and the empty folder's status page gets a New Note button:

<<< @/figures/tutorial/actions-menus-shortcuts/src/screens/notes-screen.tsx{5-6,35-45,61-68} [src/screens/notes-screen.tsx]

[`AdwWindowTitle`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.WindowTitle.html) shows a title with a subtitle under it. `NotesTitle` reads the count with `useNotes`, so the header waits for the folder with the rest of the window.

## Keyboard shortcuts

`actionAccels` on the application element binds keys to actions by their prefixed names. The application element declares `quit` in its own `actions` prop, so its name is `app.quit`. `src/app.tsx` now holds only the application element:

<<< @/figures/tutorial/actions-menus-shortcuts/src/app.tsx{1-2,4,6-24} [src/app.tsx]

- Ctrl+N, Ctrl+? and Ctrl+Q are the [standard GNOME keys](https://developer.gnome.org/hig/reference/keyboard.html) for New, Keyboard Shortcuts and Quit. `<Control>question` is GTK's name for Ctrl+?.
- Menus read the same table and show each key beside its item. See [Keyboard accelerators](/guide/actions#keyboard-accelerators).
- `quit()` from `@gtkx/react` ends the app, as closing the window does.

`src/dialogs/shortcuts.tsx` lists the keys in an `AdwShortcutsDialog`:

<<< @/figures/tutorial/actions-menus-shortcuts/src/dialogs/shortcuts.tsx [src/dialogs/shortcuts.tsx]

- An item with an `actionName` shows that action's keys from `actionAccels`, so changing a key in `src/app.tsx` updates the dialog too.
- The items describe shortcuts and don't register them. See [The shortcuts dialog](/guide/actions#the-shortcuts-dialog).

## Mount the dialogs

Which dialog is open is React state. `Window` keeps a `dialog` value that the Keyboard Shortcuts and About actions set, and `src/dialogs/dialogs.tsx` renders the matching dialog:

<<< @/figures/tutorial/actions-menus-shortcuts/src/dialogs/dialogs.tsx [src/dialogs/dialogs.tsx]

<<< @/figures/tutorial/actions-menus-shortcuts/src/dialogs/about.tsx [src/dialogs/about.tsx]

- A dialog presents itself over the window when it mounts and closes when it unmounts. Its close button and Escape call `onClosed`, which sets `dialog` back to `none`. Without `onClosed` the dialog would stay open. See [Dialogs](/guide/modals-and-portals#dialogs).
- The about dialog's name, description and credits go through `t()`; the developer name and copyright stay as written. [`AdwAboutDialog`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.AboutDialog.html) lists its other properties, and [About dialog metadata](/guide/modals-and-portals#about-dialog-metadata) covers its credit and legal sections.

## Run it

Press Ctrl+N. An Untitled note opens in the editor, and the sidebar title counts one more note. Open the main menu: New Note and Keyboard Shortcuts show their keys. Ctrl+Shift+P switches to the preview and back, and the eye button follows. Ctrl+? opens the shortcuts dialog, and Ctrl+Q quits.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-actions-menus-shortcuts-light.png" width="720" height="480" loading="lazy" alt="The Notes window with an empty Untitled note open and listed first in the sidebar, the sidebar title reading 6 notes, and the main menu open with New Note (Ctrl+N), Keyboard Shortcuts (Ctrl+?) and About Notes." />
    <img class="result-dark" src="/figures/tutorial-actions-menus-shortcuts-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with an empty Untitled note open and listed first in the sidebar, the sidebar title reading 6 notes, and the main menu open with New Note (Ctrl+N), Keyboard Shortcuts (Ctrl+?) and About Notes." />
    <figcaption>Captured from <a href="#menus"><code>src/components/window.tsx</code></a> above, after Ctrl+N and with the main menu open.</figcaption>
</figure>

Notes now creates, edits, saves and previews notes, which ends Build Notes. The chapters after this one are optional.
