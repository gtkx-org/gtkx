---
description: "Read Markdown files from a folder with Node's file APIs and list them in a GTK list view."
---

# List the Notes

Read the `.md` files in the notes folder with Node's `fs/promises` and list them, newest first, in a GTK list view.

## Find the notes folder

Notes keeps its files in a `Notes` folder inside the user's Documents folder:

<<< @/figures/tutorial/the-notes-folder/src/notes/files.ts [src/notes/files.ts]

[`GLib.getUserSpecialDir`](https://docs.gtk.org/glib/func.get_user_special_dir.html) returns the Documents folder set in `user-dirs.dirs`, which the desktop may have localized or moved, or `null` when there is none; Notes then uses the home folder.

`readNotes` creates the folder on first launch, keeps the visible `.md` files, and reads them in parallel. `readNote` calls `stat` before reading a file, which gives its modification time and skips anything that isn't a file, such as a folder named `something.md`.

## Read the notes

A `Note` is the file's name without `.md`, its text, its modification time in milliseconds, and an excerpt for the list:

<<< @/figures/tutorial/the-notes-folder/src/notes/note.ts [src/notes/note.ts]

The excerpt is the first line that is neither empty nor a heading, as written, so Markdown such as `**bold**` shows its asterisks.

## Share the notes

Install [Zustand](https://zustand.docs.pmnd.rs/learn/getting-started/introduction), a store library whose stores are hooks that any component can read, with no provider around them:

```bash
npm install zustand
```

`src/notes/notes-store.ts` creates the store, which holds the open folder, its notes, and an `open` action that reads them:

<<< @/figures/tutorial/the-notes-folder/src/notes/notes-store.ts [src/notes/notes-store.ts]

- `create` returns the store as a hook, `useNotesStore`. A component passes it a selector, such as `(state) => state.notes`, and re-renders when the value it selects changes. See [`create`](https://zustand.docs.pmnd.rs/reference/apis/create).
- `notes` maps each note's name to the note. `open` records the folder in `folder`, empties `notes`, and keeps the promise of the folder's read in `read`.
- `useNotes` takes a selector like `useNotesStore`, but first passes `read` to React's [`use`](https://react.dev/reference/react/use). While the read runs, the component suspends, and if the read fails, `use` throws its error. Later changes to `notes` leave `read` as it is, so they never suspend the component again.
- `open` returns a function that closes the folder: it aborts the read, so a read that finishes afterwards sets no state.
- The scaffold's [Strict Mode](/guide/getting-started#the-entry-point-src-index-tsx) opens the folder, closes it and opens it again, so no component receives the first `read`. The empty `catch` keeps a failure of that one from stopping the app; `use` still throws the error of the second.

## Wait for the folder

A component that calls `useNotes` needs a [`Suspense`](https://react.dev/reference/react/Suspense) boundary above it, which shows a fallback while the read runs, and an error boundary, which shows another one if the read fails. Install [react-error-boundary](https://github.com/bvaughn/react-error-boundary), whose `ErrorBoundary` component catches the errors its children throw:

```bash
npm install react-error-boundary
```

`src/components/folder-boundary.tsx` wraps whatever shows a folder's notes:

<<< @/figures/tutorial/the-notes-folder/src/components/folder-boundary.tsx [src/components/folder-boundary.tsx]

- `FolderBoundary` renders its children only once the store has opened `folder`. The effect that opens it runs after the first render, so until then there is no read to wait for, and the boundary shows `FolderLoading` itself.
- `Suspense` shows `FolderLoading`, a spinner under a header bar, while the folder is read.
- `ErrorBoundary` catches the error that `use` throws and shows `FolderError` in place of its children. Reading fails when the path names a file rather than a folder, or a folder you aren't allowed to read. `getErrorMessage` from react-error-boundary gives the error's message, which says why.

## List the notes

Install `@gtkx/components`, which renders GTK's list widgets from data:

```bash
npm install @gtkx/components
```

The notes screen reads the notes with `useNotes`, so it renders only once the folder has been read. It shows the empty state from [Create a Window](/tutorial/your-first-window) when the folder has no notes, and otherwise a list of every note, newest first:

<<< @/figures/tutorial/the-notes-folder/src/screens/notes-screen.tsx [src/screens/notes-screen.tsx]

- `ListView` takes `items` as `{ id, value }` pairs and a `renderItem` for each row. The note's name is its ID, which is unique within a folder. [List components](/guide/components#list-components) covers selection and how IDs keep rows' state.
- `isFlat` says no item has children, so the list skips looking for a tree.
- GTK names a list row from its own accessible label, not from its content, so `rowProps` labels each row with the note's name.
- The `navigation-sidebar` style class gives the rows Adwaita's sidebar look, and the `heading`, `dimmed` and `caption` classes style the labels; see [Style classes](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/style-classes.html). Both labels end in an ellipsis when the window is too narrow, and the scrolled window never scrolls sideways.

The app opens the notes folder and shows the screen, inside `FolderBoundary`, in place of the status page:

<<< @/figures/tutorial/the-notes-folder/src/app.tsx{9-13,17-20,26-27,32-36} [src/app.tsx]

- The effect returns the function `open` returned, so React closes the folder when the app unmounts; see [Synchronizing with Effects](https://react.dev/learn/synchronizing-with-effects).
- `defaultWidth` and `defaultHeight` open the window at 360 by 480. Without them, the window would open at the size of the spinner it shows first, too short for the empty state.

## Run it

Save the files. The new imports restart the app, which creates the notes folder if it is missing and shows the empty state. Create the sample notes below in the folder, `~/Documents/Notes` on most desktops, in the order shown: the checks and figures of later chapters use them.

::: details The sample notes

<<< @/figures/tutorial/fixtures/Recipes.md [Recipes.md]

<<< @/figures/tutorial/fixtures/Book club.md [Book club.md]

<<< @/figures/tutorial/fixtures/Trip to Lisbon.md [Trip to Lisbon.md]

<<< @/figures/tutorial/fixtures/Meeting notes.md [Meeting notes.md]

<<< @/figures/tutorial/fixtures/Website relaunch.md [Website relaunch.md]

:::

Close the window and run `npm run dev` again: the app reads the folder only when it starts until [Save and Watch Files](/tutorial/saving-and-watching) watches it. The window lists the notes, newest first. If `Notes` is a file, or a folder you can't read, the window says Can’t Open Folder instead, with the reason under it.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-the-notes-folder-light.png" width="360" height="480" loading="lazy" alt="The Notes window listing five notes, newest first: Website relaunch, Meeting notes, Trip to Lisbon, Book club and Recipes, each name above its first line of text in dimmed type." />
    <img class="result-dark" src="/figures/tutorial-the-notes-folder-dark.png" width="360" height="480" loading="lazy" alt="The Notes window listing five notes, newest first: Website relaunch, Meeting notes, Trip to Lisbon, Book club and Recipes, each name above its first line of text in dimmed type." />
    <figcaption>Captured from <a href="#list-the-notes"><code>src/app.tsx</code></a> above.</figcaption>
</figure>
