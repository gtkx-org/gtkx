---
description: "Read Markdown files from a folder with Node's file APIs and list them in a GTK list view."
---

# List the Notes

Read the `.md` files in the notes folder with Node's `fs/promises` and list them, newest first, in a GTK list view. Each note is a plain file, so any editor or sync tool can change it.

## Find the notes folder

Notes keeps its files in a `Notes` folder inside the user's Documents folder:

<<< @/figures/tutorial/the-notes-folder/src/notes/files.ts [src/notes/files.ts]

[`GLib.getUserSpecialDir`](https://docs.gtk.org/glib/func.get_user_special_dir.html) returns the Documents folder set in `user-dirs.dirs`, which the desktop may have localized or moved, or `null` when there is none; Notes then uses the home folder. `@gtkx/gi/glib` holds the GLib bindings, generated like the elements in `@gtkx/jsx`.

The rest is ordinary Node.js code, since a GTKX app is a Node.js program ([Why Node.js](/guide/why-gtkx#why-node-js)). `readNotes` creates the folder on first launch, keeps the visible `.md` files, and reads them in parallel. `readNote` calls `stat` before reading a file, which gives its modification time and skips anything that isn't a file, such as a folder named `something.md`.

## Read the notes

A `Note` is the file's name without `.md`, its text, its modification time in milliseconds, and an excerpt for the list:

<<< @/figures/tutorial/the-notes-folder/src/notes/note.ts [src/notes/note.ts]

The excerpt is the first line that is neither empty nor a heading, as written, so Markdown such as `**bold**` shows its asterisks. [Render the Preview](/tutorial/the-markdown-preview) parses the Markdown and takes the excerpt from the parsed text instead.

## Share the notes

The list, and later the editor and search, need the same notes. Install [Zustand](https://zustand.docs.pmnd.rs/learn/getting-started/introduction), a store library whose stores are hooks that any component can read, with no provider around them:

```bash
npm install zustand
```

`src/notes/notes-store.ts` creates the store, which holds the notes and an `open` action that loads them from a folder:

<<< @/figures/tutorial/the-notes-folder/src/notes/notes-store.ts [src/notes/notes-store.ts]

- `notes` is `null` until the folder has loaded, then a map from each note's name to the note.
- `create` returns the store as a hook, `useNotesStore`. A component passes it a selector, such as `(state) => state.notes`, and re-renders when the value it selects changes. See [`create`](https://zustand.docs.pmnd.rs/reference/apis/create).
- `open` returns a function that closes the folder: it aborts the read, so a read that finishes afterwards sets no state, and empties the store.

## List the notes

Install `@gtkx/components`, which renders GTK's list widgets from data:

```bash
npm install @gtkx/components
```

The notes screen shows a spinner while the folder loads, the empty state from [Create a Window](/tutorial/your-first-window) when it has no notes, and otherwise a list of every note, newest first:

<<< @/figures/tutorial/the-notes-folder/src/components/notes-screen.tsx [src/components/notes-screen.tsx]

- `ListView` takes `items` as `{ id, value }` pairs and a `renderItem` for each row. The note's name is its ID, which is unique within a folder. [List components](/guide/components#list-components) covers selection and how IDs keep rows' state.
- `isFlat` says no item has children, so the list skips looking for a tree.
- GTK names a list row from its own accessible label, not from its content, so `rowProps` labels each row with the note's name. Screen readers announce it, and [Test the App](/tutorial/testing) finds rows by it.
- The `navigation-sidebar` style class gives the rows Adwaita's sidebar look, and the `heading`, `dimmed` and `caption` classes style the labels; see [Style classes](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/style-classes.html). Both labels end in an ellipsis when the window is too narrow, and the scrolled window never scrolls sideways.

The app opens the notes folder and shows the screen in place of the status page:

<<< @/figures/tutorial/the-notes-folder/src/app.tsx{9-12,16-18,29} [src/app.tsx]

Reading the folder is a side effect, so `App` opens it in an effect, which React runs once the window has mounted. The effect returns the function `open` returned, so React closes the folder when the app unmounts; see [Synchronizing with Effects](https://react.dev/learn/synchronizing-with-effects). Actions keep their identity for as long as the store exists, so listing `open` as a dependency doesn't reopen the folder when the app renders again.

## Run it

Save the files. The new imports restart the app, which creates the notes folder if it is missing and shows the empty state. Add a few `.md` files to the folder, `~/Documents/Notes` on most desktops, then close the window and run `npm run dev` again: the app reads the folder only when it starts until [Save and Watch Files](/tutorial/saving-and-watching) watches it. The window lists the notes, newest first.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-the-notes-folder-light.png" width="360" height="294" loading="lazy" alt="The Notes window listing five notes, newest first: Website relaunch, Meeting notes, Trip to Lisbon, Book club and Recipes, each name above its first line of text in dimmed type." />
    <img class="result-dark" src="/figures/tutorial-the-notes-folder-dark.png" width="360" height="294" loading="lazy" alt="The Notes window listing five notes, newest first: Website relaunch, Meeting notes, Trip to Lisbon, Book club and Recipes, each name above its first line of text in dimmed type." />
    <figcaption>Captured from <a href="#list-the-notes"><code>src/app.tsx</code></a> above.</figcaption>
</figure>
