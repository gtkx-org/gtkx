---
description: "Rename notes in a validating dialog and move them to the trash with an undo toast."
---

# Rename, Trash, and Undo

Rename the open note in a dialog that checks the new name, and move notes to the desktop trash with an Undo toast.

## Rename a note

A note menu joins the preview toggle at the end of the note's header bar. `src/components/note-menu.tsx` holds both buttons, and the menu's items run two new window actions, `win.rename-note` and `win.trash-note`:

<<< @/figures/tutorial/trash-and-toasts/src/components/note-menu.tsx [src/components/note-menu.tsx]

- The main menu's items act on the whole app. The note menu's act on the open note, which makes it what the [GNOME HIG](https://developer.gnome.org/hig/patterns/controls/menus.html#secondary-menus) calls a secondary menu. See [Menus](/guide/actions#menus).
- `PreviewToggle` is the toggle button from [Add Menus and Shortcuts](/tutorial/actions-menus-shortcuts#menus), moved out of `src/components/window.tsx` unchanged.

F2 renames the open note, and the shortcuts dialog lists the key:

<<< @/figures/tutorial/trash-and-toasts/src/app.tsx{11} [src/app.tsx]

<<< @/figures/tutorial/trash-and-toasts/src/components/shortcuts.tsx{29-32} [src/components/shortcuts.tsx]

Both actions need the open note's name and are disabled while no note is open. `useOpenNoteName` from [Select the open note](/tutorial/the-note-editor#select-the-open-note) can't provide it yet: `useNavigationState` works only inside a navigator, and `WindowActions` renders outside `NavigationContainer`. In `src/navigation.ts`, the hook switches to `useRootNavigationState`, and two new functions read the route through the container ref:

<<< @/figures/tutorial/trash-and-toasts/src/navigation.ts{4,22-39,41,45,47-54} [src/navigation.ts]

- `useRootNavigationState` takes the container ref and a selector, and re-renders its component after every navigation, wherever that component renders. It returns `undefined` until the container is ready, which the hook turns into `null`. The note list calls `useOpenNoteName` as before. See [Hooks](/guide/navigation#hooks).
- `openNoteName` reads the name when a command runs instead of when a component renders. It returns `null` while the list shows or before the container is ready. See the container's [ref methods](https://reactnavigation.org/docs/navigation-container/#methods-on-the-ref).
- `closeNoteIfOpen` goes back to the list when the given note is open. [Move to the trash](#move-to-the-trash) uses it.

The note screen's `headerEnd` holds both buttons from `note-menu.tsx`:

<<< @/figures/tutorial/trash-and-toasts/src/components/window.tsx{4,14,95-98} [src/components/window.tsx]

Rename shows `RenameDialog`, an `AdwAlertDialog` with an entry for the new name:

<<< @/figures/tutorial/trash-and-toasts/src/components/rename-dialog.tsx [src/components/rename-dialog.tsx]

- `draft` holds the entry's text and starts as the current name. `onChanged` updates it on every keystroke.
- `canRename` enables the Rename response only for a name that is new, valid and not taken by another note. `isTaken` selects from the store whether a note already has the draft name, and `isValidName` is in [Move to the trash](#move-to-the-trash).
- Picking Rename calls the `renameNote` command from `useNoteCommands`, which [Undo from a toast](#undo-from-a-toast) shows. The dialog renames the note itself, so the window doesn't have to pass a callback through `Dialogs`.
- `defaultResponse` with the entry's `activatesDefault` makes Enter pick Rename, and `closeResponse` makes Escape pick Cancel. Either way `onResponse` runs and calls `onClose`, which unmounts the dialog. See [Dialogs](/guide/modals-and-portals#dialogs).
- `SUGGESTED` gives Rename the accent color. [`AdwAlertDialog`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.AlertDialog.html) lists the other response appearances.

The `Dialog` union gains a `rename` kind that carries the note's name, and `Dialogs` renders `RenameDialog` for it:

<<< @/figures/tutorial/trash-and-toasts/src/components/dialogs.tsx{2,5-9,24-26} [src/components/dialogs.tsx]

## Move to the trash

`src/notes/files.ts` gains the file operations:

<<< @/figures/tutorial/trash-and-toasts/src/notes/files.ts{1,3-11,80-117,143,148-149} [src/notes/files.ts]

- Node's [`rename`](https://nodejs.org/api/fs.html#fspromisesrenameoldpath-newpath) replaces a file that already has the new name, so `renameNote` checks for one first and fails instead. Unlike the `wx` flag in [Window actions](/tutorial/actions-menus-shortcuts#window-actions), the check and the rename are separate steps: a file that another program creates between them is still replaced. Node has no rename that refuses to replace.
- `trashNote` moves the file to the desktop trash with [`Gio.File.trashAsync`](https://docs.gtk.org/gio/method.File.trash_async.html), so a mistaken trash can also be undone from the Trash in Files. GTKX turns GIO's async and finish pair into one method that returns a promise and rejects on failure. See [Async Operations](/guide/async-operations).
- `isValidName` rejects an empty name, a name with whitespace at either end, a `/`, which would point into another folder, and a leading `.`, which hides the file from the note list.

The store's `rename` and `trash` actions run these operations and update the list:

<<< @/figures/tutorial/trash-and-toasts/src/notes/notes-store.ts{12-13,26,42-43,73,78,92,103-106,177-181,206-232} [src/notes/notes-store.ts]

- `settle` runs a save still waiting out its delay from [Save and Watch Files](/tutorial/saving-and-watching) at once, then waits for the note's latest write, which `write` now keeps in `writes`. Without it, that save would write the old name after the rename or trash and bring the file back.
- `saved.delete` drops the text the app last wrote under the old name. Otherwise a note restored from the Trash in Files would match that text, and the watcher would skip it as the app's own write.
- `rename` moves the note to its new key in the list and keeps its text and modification time.
- `trash` keeps the note's text and resolves to a function that restores the note by writing the text back with `create`. [Undo from a toast](#undo-from-a-toast) calls it.

## Undo from a toast

`useNoteCommands` gains the commands that the dialog and the actions run:

<<< @/figures/tutorial/trash-and-toasts/src/components/window-actions.tsx{4,14-15,26-42,46-48,63-64,69-86,104} [src/components/window-actions.tsx]

- `WindowActions` calls `useOpenNoteName`, so opening and closing a note enables and disables `rename-note` and `trash-note`, and their menu items with them.
- `renameNote` opens the note under its new name once the file is renamed. A failure, such as a name another program took after the dialog checked it, shows in a toast.
- The `trashNote` command closes the note if it is open, so the editor can't save into a file that is gone, and moves the file to the trash.
- The toast that follows has an Undo button, the [GNOME HIG](https://developer.gnome.org/hig/patterns/feedback/toasts.html)'s common use for a toast after a destructive action. See [Toasts](/guide/components#toasts).
- Undo calls the function that `trash` returned, which writes the kept text back with `create`, and opens the note. GIO doesn't say where in the trash the file went, so Undo makes a new file rather than restoring the old one, which stays in the trash. The new file has a new modification time, so the note returns at the top of the list. If another note took the name in the meantime, `create` picks the next free one, and `openNote` opens whichever name it used.
- `useMarkup: false` shows the note's name as plain text, as for the error toasts.

## Run it

Open a note and press F2. Rename stays disabled until the name is new, valid and unused, and Enter renames the note. Open the note menu and choose Move to Trash: the note leaves the list, the sidebar title counts one fewer note, and a toast offers Undo. Click Undo and the note comes back and opens.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-trash-and-toasts-light.png" width="720" height="480" loading="lazy" alt="The Notes window after Recipes was moved to the trash: the sidebar lists four notes, the content pane reads No Note Selected, and a toast at the bottom reads “Recipes” moved to Trash with an Undo button." />
    <img class="result-dark" src="/figures/tutorial-trash-and-toasts-dark.png" width="720" height="480" loading="lazy" alt="The Notes window after Recipes was moved to the trash: the sidebar lists four notes, the content pane reads No Note Selected, and a toast at the bottom reads “Recipes” moved to Trash with an Undo button." />
    <figcaption>Captured from <a href="#undo-from-a-toast"><code>src/components/window-actions.tsx</code></a> above, after Move to Trash on Recipes.</figcaption>
</figure>
