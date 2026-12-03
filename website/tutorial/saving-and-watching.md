---
description: "Save edits with debounced writes and show changes other programs make to the notes folder."
---

# Save and Watch Files

Write edits back to their files without blocking typing, and show notes that another editor or a sync tool adds, changes or removes while the app runs.

## Save edits

Writing the file on every keystroke would save once per character, two writes of the same file could finish out of order, and a write cut short by a crash would leave half a note behind. Install [es-toolkit](https://es-toolkit.dev/), whose `debounce` waits until typing pauses, and [write-file-atomic](https://github.com/npm/write-file-atomic#readme), which writes a file atomically and in order, with its type declarations:

```bash
npm install es-toolkit write-file-atomic
npm install --save-dev @types/write-file-atomic
```

`files.ts` gains `writeNote`, which saves a note's text with write-file-atomic, and `readNote` returns `null` for a file that no longer exists, which is how the watcher learns that a note was deleted:

<<< @/figures/tutorial/saving-and-watching/src/notes/files.ts{4,16,21-25,27-44,60-64} [src/notes/files.ts]

- `writeFileAtomic` writes the text to a temporary file beside the note, named after it with a number added, such as `Groceries.md.2669376862`, then renames it over the note, so the file holds either the old text or the new one, never part of it.
- Writes of the same file wait for each other and run in the order they started. Writes of different notes run side by side.
- The new file keeps the note's permissions, and a note that is a symbolic link stays one: the write replaces the file the link points to.

The editor reports each change to its buffer:

<<< @/figures/tutorial/saving-and-watching/src/editor/note-editor.tsx{11-13,34-42} [src/editor/note-editor.tsx]

`onChanged` handles the buffer's [`changed`](https://docs.gtk.org/gtk4/signal.TextBuffer.changed.html) signal, and `getText` reads the buffer from its start to its end. The `text` prop still fills the buffer: GTKX writes it only when it differs from the buffer's text, so typing never resets the cursor, and writing it doesn't call `onChanged`; see [The JSX prop model](/guide/jsx-elements#the-jsx-prop-model).

The note screen passes each change to the store's `edit` action:

<<< @/figures/tutorial/saving-and-watching/src/screens/note-screen.tsx{6,13,26-32} [src/screens/note-screen.tsx]

## Watch the folder

Install [chokidar](https://github.com/paulmillr/chokidar), which watches a folder for changes to its files:

```bash
npm install chokidar
```

The store edits the notes in memory, saves them, and watches the folder for changes made by other programs:

<<< @/figures/tutorial/saving-and-watching/src/notes/notes-store.ts{1-4,7-10,14-24,30-31,34-53,57,59-126,130-131,133-155,158,161,165-170} [src/notes/notes-store.ts]

- For the folder it opens, `open` keeps the text of each note as the app last read or wrote it in `saved`, and the notes whose saves are failing in `failing`. `folder` holds `saved` and `save` for the actions, which Zustand's `get` reads from inside an action.
- `edit` updates the note at once, with the current time as its modification time, and calls `save`. The list shows the new excerpt, and the edited note moves to the top. An edit comes from an open note, so `currentFolder` throws if no folder is open.
- `save` is es-toolkit's [`debounce`](https://es-toolkit.dev/reference/function/debounce.html) of a function that writes every note whose text differs from `saved`. Each call restarts its 400-millisecond timer, so a burst of typing becomes one save after the last change. Each save writes the note's current text, and a save that starts while the previous one is still writing waits behind it, so the newest text always lands last.
- `write` records the text in `saved` before the write starts, so the watcher recognizes the event the write causes. When a write fails, the file doesn't hold its text, so `write` removes the text from `saved`, unless a newer save has replaced it there, and calls `onSaveError` once: the note's failures stay quiet until one of its saves succeeds, so a full disk doesn't report every pause in typing.
- `withNote` builds a new map for every change. A selector that returns the same map as before doesn't re-render its component, so changing the map in place would leave the screens showing old notes; see [Map and Set Usage](https://zustand.docs.pmnd.rs/learn/guides/maps-and-sets-usage).
- The watcher that chokidar's `watch` returns emits `all` with the kind of change and the path of each file added, changed or removed in the folder. The listener ignores the kind and rereads the file: a note that now exists is added or replaced, and one that doesn't is removed.
- The options limit the watch to the notes ([API](https://github.com/paulmillr/chokidar#api)). `ignoreInitial` skips the files already in the folder, which the read has just listed, and `depth: 0` leaves subfolders alone. `ignored` skips every file whose name `noteName` rejects, such as the temporary files that write-file-atomic saves through and the hidden ones some editors use; it checks only files, because it also sees the notes folder itself.
- An editor that saves by renaming a temporary file over the note reports one change rather than a removal and an addition, through chokidar's `atomic` option, which is on by default.
- `refresh` compares the file's text with `saved`. The same text is the app's own save, or no change at all, and the note stays as it is. Any other text came from another program: it replaces the note, the open editor shows it, and `saved` takes it.
- When the note also has edits still waiting to be saved, the file wins, and `onReplaced` tells the user that their unsaved edits were replaced. The waiting save then finds the note's text equal to `saved`, so it doesn't write over the other program's change.
- The watcher starts once the read has set the notes, and the folder's abort signal closes it. Closing the folder stops the watch, and a read that finishes afterwards neither starts a watcher nor sets state. Closing first calls `flush`, which runs a save still waiting out its delay at once. When the window closes, the app writes the last edits, and the Node process exits once they finish; an open watcher would keep it running. See [Ending work on unmount](/guide/application-lifecycle#ending-work-on-unmount).
- chokidar reports a failure, such as the system running out of file watches, as an `error` event. Node's [`once`](https://nodejs.org/api/events.html#eventsonceemitter-name-options) waits for the watcher's `ready` event and rejects on an `error` before it, so `read` rejects and `FolderError` from [Wait for the folder](/tutorial/the-notes-folder#wait-for-the-folder) shows the failure.
- An `error` after `ready`, such as the folder losing its read permission while the app runs, goes to `failFolder`. chokidar's types give the error as `unknown`, so the listener wraps anything that isn't an `Error`. `failFolder` puts a rejected promise in `read`, so `FolderError` shows it the same way and offers Preferences to choose another folder. Node ends the process when a rejected promise has no handler by the time its rejection is checked, which can come before React renders the boundary and reads the promise with `use`, so `failFolder` attaches an empty handler before it stores the promise. The rejection still reaches `use`.
- A note that can't be read while the folder can, such as a file whose permissions were taken away, rejects `refresh`. `leaveOut` takes the note out of the list and calls `onReadError`, rather than showing the whole folder as broken. The next change to the file, such as its permissions coming back, rereads it and brings the note back.

## Report a failed save

A toast from `@gtkx/components` names a note that couldn't be saved, couldn't be read, or whose unsaved edits another program replaced; [Toasts](/guide/components#toasts) covers the provider and `useToast`. `ToastProvider` wraps the window's content, and the `ToastOverlay` inside it wraps the navigator, so the toasts show over both panes. `useToast` works only below the provider, so the navigator and the effect that opens the folder move into a `NoteNavigation` component below it, which passes `open` the callbacks that show the toasts:

<<< @/figures/tutorial/saving-and-watching/src/app.tsx{1,10,18-91,106-110} [src/app.tsx]

- `timeout: 0` keeps the toast until the user dismisses it ([`timeout`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/property.Toast.timeout.html)), so the message isn't missed while typing.
- `useMarkup: false` shows the title as written. Adwaita reads toast titles as Pango markup by default, and a note's name can contain `&` or `<`.
- The store keeps the callbacks for as long as the folder stays open. [`useEffectEvent`](https://react.dev/reference/react/useEffectEvent) makes `showSaveError`, `showReplaced` and `showReadError` read the current `t` and `show` whenever they run, without making them dependencies of the effect, which would reopen the folder when they change. Each callback calls its Effect Event from a function of its own, because React lets an Effect call an Effect Event but not pass it on. <span v-pre>`{{name}}`</span> inserts the note's name; see [Internationalization](/guide/internationalization).

## Run it

Save the files. The new imports restart the app. Open a note and type: about half a second after the last keystroke, its file in the notes folder holds the new text, and the note moves to the top of the list.

Add, change or delete a `.md` file in the folder from another program, and the list follows. Changing the open note's file updates the editor, and deleting it shows Note Not Found.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-saving-and-watching-light.png" width="720" height="480" loading="lazy" alt="The Notes window with Website relaunch open in the editor and a new note, Groceries, at the top of the sidebar list above the five earlier notes." />
    <img class="result-dark" src="/figures/tutorial-saving-and-watching-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with Website relaunch open in the editor and a new note, Groceries, at the top of the sidebar list above the five earlier notes." />
    <figcaption>Captured from <a href="#report-a-failed-save"><code>src/app.tsx</code></a> above, after opening Website relaunch and writing <code>Groceries.md</code> into the notes folder from outside the app.</figcaption>
</figure>
