---
description: "Rename notes in a validating dialog and move them to the trash with an undo toast."
---

# Rename, Trash, and Undo

Rename the open note in a dialog that checks the new name, and move notes to the desktop trash with an Undo toast.

## Rename a note

A note menu joins the preview toggle at the end of the note's header bar. `src/components/note-menu.tsx` holds both buttons, and the menu's items run two new window actions, `win.rename-note` and `win.trash-note`:

<<< @/figures/tutorial/trash-and-toasts/src/components/note-menu.tsx [src/components/note-menu.tsx]

`PreviewToggle` is the toggle button from [Add Menus and Shortcuts](/tutorial/actions-menus-shortcuts#menus), moved out of `src/components/window.tsx` unchanged.

F2 renames the open note, and the shortcuts dialog lists the key:

<<< @/figures/tutorial/trash-and-toasts/src/app.tsx{10} [src/app.tsx]

<<< @/figures/tutorial/trash-and-toasts/src/dialogs/shortcuts.tsx{29-32} [src/dialogs/shortcuts.tsx]

Both actions need the open note's name and are disabled while no note is open. Window actions render outside the navigator, so `useOpenNoteName`, in `src/navigation.ts`, now uses [`useRootNavigationState`](/reference/@gtkx/navigation/functions/useRootNavigationState), and two new functions read the route through the container ref:

<<< @/figures/tutorial/trash-and-toasts/src/navigation.ts{4,6,17-34,36,40} [src/navigation.ts]

`closeNoteIfOpen` returns to the list when the given note is open. It dispatches `popToTop`, because `goBack` would keep the note mounted behind the list on a narrow window.

The note screen's `headerEnd` holds both buttons from `note-menu.tsx`:

<<< @/figures/tutorial/trash-and-toasts/src/components/window.tsx{4,16,101-104} [src/components/window.tsx]

Rename shows `RenameDialog`, an `AdwAlertDialog` with an entry for the new name:

<<< @/figures/tutorial/trash-and-toasts/src/dialogs/rename-dialog.tsx [src/dialogs/rename-dialog.tsx]

- `canRename` enables the Rename response only for a name that is new, valid and not taken by another note. `isTaken` selects from the store whether a note already has the draft name, and `isValidName` is in [Move to the trash](#move-to-the-trash).
- Picking Rename calls the `renameNote` command from `useNoteCommands`, which [Undo from a toast](#undo-from-a-toast) shows.
- Enter picks Rename and Escape picks Cancel. Either way `onResponse` calls `onClose`, which unmounts the dialog; see [Dialogs](/guide/modals-and-portals#dialogs).

The `Dialog` union gains a `rename` kind that has the note's name, and `Dialogs` renders `RenameDialog` for it:

<<< @/figures/tutorial/trash-and-toasts/src/dialogs/dialogs.tsx{2,8-9,24-26} [src/dialogs/dialogs.tsx]

## Move to the trash

`src/notes/files.ts` gains the file operations:

<<< @/figures/tutorial/trash-and-toasts/src/notes/files.ts{1,9,103-143} [src/notes/files.ts]

- Node's [`rename`](https://nodejs.org/api/fs.html#fspromisesrenameoldpath-newpath) replaces a file that already has the new name, so `renameNote` checks for one first. A file created between the two steps is still replaced.
- `trashNote` moves the file to the desktop trash with [`Gio.File.trashAsync`](https://docs.gtk.org/gio/method.File.trash_async.html), so a mistaken trash can also be undone from the Trash in Files; see [Async operations](/guide/calling-native-apis#async-operations).
- `isValidName` rejects an empty name, a name with whitespace at either end, a `/`, which would point into another folder, and a leading `.`, which hides the file from the note list.

The store's `rename` and `trash` actions run these operations and update the list:

<<< @/figures/tutorial/trash-and-toasts/src/notes/notes-store.ts{11-12,25,41-42,103-106,209-213,238-264} [src/notes/notes-store.ts]

- `settle` runs a save still waiting out its delay from [Save and Watch Files](/tutorial/saving-and-watching) at once, then waits for the note's latest write. Without it, a write still running could bring the file back under its old name.
- `trash` keeps the note's text and resolves to a function that restores the note by writing the text back with `create`. [Undo from a toast](#undo-from-a-toast) calls it.

## Undo from a toast

`useNoteCommands` gains the commands that the dialog and the actions run:

<<< @/figures/tutorial/trash-and-toasts/src/components/window-actions.tsx{5,11,14-15,26-43,47-49,64-65,70-87} [src/components/window-actions.tsx]

- `WindowActions` calls `useOpenNoteName`, so opening and closing a note enables and disables `rename-note` and `trash-note`, and their menu items with them.
- `renameNote` closes the note if it is open, so the editor can't save under the old name, and opens it under its new name once the file is renamed.
- `trashNote` closes the note if it is open, so the editor can't save into a file that is gone, and moves the file to the trash.
- The [toast](/guide/components#toasts) that follows has an Undo button. Undo writes the kept text back as a new file and opens the note. The trashed file stays in the trash.

## Run it

Open a note and press F2. Rename stays disabled until the name is new, valid and unused, and Enter renames the note. Open the note menu and choose Move to Trash: the note leaves the list, the sidebar title counts one fewer note, and a toast offers Undo. Click Undo and the note comes back and opens.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-trash-and-toasts-light.png" width="720" height="480" loading="lazy" alt="The Notes window after Recipes was moved to the trash: the sidebar lists four notes, the content pane reads No Note Selected, and a toast at the bottom reads “Recipes” moved to Trash with an Undo button." />
    <img class="result-dark" src="/figures/tutorial-trash-and-toasts-dark.png" width="720" height="480" loading="lazy" alt="The Notes window after Recipes was moved to the trash: the sidebar lists four notes, the content pane reads No Note Selected, and a toast at the bottom reads “Recipes” moved to Trash with an Undo button." />
    <figcaption>Captured from <a href="#undo-from-a-toast"><code>src/components/window-actions.tsx</code></a> above, after Move to Trash on Recipes.</figcaption>
</figure>
