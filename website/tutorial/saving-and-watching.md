---
description: "Save edits with debounced writes and show changes other programs make to the notes folder."
---

# Save and Watch Files

Write edits back to their files without blocking typing, and show notes that another editor or a sync tool adds, changes or removes while the app runs.

## Save edits

Install [es-toolkit](https://es-toolkit.dev/), whose `debounce` waits until typing pauses, and [write-file-atomic](https://github.com/npm/write-file-atomic#readme), which writes a file atomically and in order, with its type declarations:

```bash
npm install es-toolkit write-file-atomic
npm install --save-dev @types/write-file-atomic
```

`files.ts` gains `writeNote`, which saves a note's text with write-file-atomic, so the file holds either the old text or the new one, never part of it. `readNote` now returns `null` for a file that no longer exists, which is how the watcher learns that a note was deleted, and it throws for one that isn't UTF-8, which a save would damage:

<<< @/figures/tutorial/saving-and-watching/src/notes/files.ts{2-9,11,15,24,29-33,35-52,56-59,61,66-72,78-82} [src/notes/files.ts]

The editor reports each change to its buffer:

<<< @/figures/tutorial/saving-and-watching/src/editor/note-editor.tsx{11-13,31,34-42} [src/editor/note-editor.tsx]

`onChanged` reports each edit. `text` replaces `defaultText`, so a change from another program also shows in the open editor. `onChange` updates the note before the handler returns, as [Controlled Props](/guide/controlled-props#updating-from-a-handler) asks.

The note screen passes each change to the store's `edit` action:

<<< @/figures/tutorial/saving-and-watching/src/screens/note-screen.tsx{6,13,26-32} [src/screens/note-screen.tsx]

## Watch the folder

Install [chokidar](https://github.com/paulmillr/chokidar), which watches a folder for changes to its files:

```bash
npm install chokidar
```

The store edits the notes in memory, saves them, and watches the folder for changes made by other programs:

<<< @/figures/tutorial/saving-and-watching/src/notes/notes-store.ts{1-3,6-9,13-23,29-30,33-52,56,58-158,161-163,165-187,192,195,200-205} [src/notes/notes-store.ts]

- `edit` updates the note at once, with the current time as its modification time, and calls `save`. The list shows the new excerpt, and the edited note moves to the top.
- `save` writes every note whose text differs from `saved`, the text the app last read or wrote, 400 milliseconds after the last change.
- `refresh` rereads each file chokidar reports and compares its text with `saved`. The same text is the app's own save. Any other text came from another program and replaces the note, also when the note has unsaved edits; `onReplaced` then tells the user. `refresh` waits for the note's latest write first, so older text never comes back.
- Closing the folder runs a waiting save at once and closes the watcher; see [Ending work on unmount](/guide/application-lifecycle#ending-work-on-unmount).
- The first failed write of a note calls `onSaveError`, and later ones stay quiet until a write succeeds. A note that can't be read, such as a link to itself, leaves the list and calls `onReadError`. A link whose target is gone counts as a deleted note. An error about the folder itself shows the error page from [Wait for the folder](/tutorial/the-notes-folder#wait-for-the-folder): chokidar then reports the folder, or a failed `lstat` inside it, which can't come from a link because `lstat` doesn't follow one.

`SIGTERM`, which ends the app at shutdown, doesn't wait for a save that closing the folder has started. Quit from a listener of your own, and Node finishes the save first; see [Handling termination signals](/guide/application-lifecycle#handling-termination-signals):

<<< @/figures/tutorial/saving-and-watching/src/index.tsx{1,11} [src/index.tsx]

## Report a failed save

A [toast](/guide/components#toasts) from `@gtkx/components` reports a note that couldn't be saved, couldn't be read, or whose unsaved edits another program replaced. `useToast` needs the `ToastProvider` above it, so the navigator and the effect that opens the folder move into `NoteNavigation`:

<<< @/figures/tutorial/saving-and-watching/src/app.tsx{1,10,18-91,106-110} [src/app.tsx]

- `timeout: 0` keeps the toast until the user dismisses it.
- `useMarkup: false` shows a note's name as written.
- [`useEffectEvent`](https://react.dev/reference/react/useEffectEvent) keeps `t` and `show` out of the effect's dependencies, so a change of either doesn't reopen the folder.

## Run it

Save the files. Open a note and type: about half a second after the last keystroke, its file in the notes folder holds the new text, and the note moves to the top of the list.

Add, change or delete a `.md` file in the folder from another program, and the list follows. Changing the open note's file updates the editor, and deleting it shows Note Not Found.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-saving-and-watching-light.png" width="720" height="480" loading="lazy" alt="The Notes window with Website relaunch open in the editor and a new note, Groceries, at the top of the sidebar list above the five earlier notes." />
    <img class="result-dark" src="/figures/tutorial-saving-and-watching-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with Website relaunch open in the editor and a new note, Groceries, at the top of the sidebar list above the five earlier notes." />
    <figcaption>Captured from <a href="#report-a-failed-save"><code>src/app.tsx</code></a> above, after opening Website relaunch and writing <code>Groceries.md</code> into the notes folder from outside the app.</figcaption>
</figure>
