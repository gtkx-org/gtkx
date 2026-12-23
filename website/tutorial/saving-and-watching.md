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

`files.ts` gains `writeNote`, which saves a note's text with write-file-atomic, and `readNote` returns `null` for a file that no longer exists, which is how the watcher learns that a note was deleted:

<<< @/figures/tutorial/saving-and-watching/src/notes/files.ts{4,16,21-25,27-44,60-64} [src/notes/files.ts]

- `writeFileAtomic` writes the text to a temporary file beside the note, named after it with a number added, such as `Groceries.md.2669376862`, then renames it over the note, so the file holds either the old text or the new one, never part of it.

The editor reports each change to its buffer:

<<< @/figures/tutorial/saving-and-watching/src/editor/note-editor.tsx{11-13,31,34-42} [src/editor/note-editor.tsx]

`onChanged` handles the buffer's [`changed`](https://docs.gtk.org/gtk4/signal.TextBuffer.changed.html) signal, and `getText` reads the buffer from its start to its end, including any text that a [text tag](/guide/jsx-elements#text-tags) hides. `text` replaces `defaultText`, so the buffer always shows the note's text. What the user types stays because `onChange` updates the note before the handler returns, and a change from another program will appear in the open editor. GTKX writes `text` only when it differs from the buffer's text, so typing never resets the cursor, and writing it doesn't call `onChanged`; see [Controlled Props](/guide/controlled-props#updating-from-a-handler).

The note screen passes each change to the store's `edit` action:

<<< @/figures/tutorial/saving-and-watching/src/screens/note-screen.tsx{6,13,26-32} [src/screens/note-screen.tsx]

## Watch the folder

Install [chokidar](https://github.com/paulmillr/chokidar), which watches a folder for changes to its files:

```bash
npm install chokidar
```

The store edits the notes in memory, saves them, and watches the folder for changes made by other programs:

<<< @/figures/tutorial/saving-and-watching/src/notes/notes-store.ts{1-4,7-10,14-24,30-31,34-53,57,59-134,138-139,141-163,166,169,173-178} [src/notes/notes-store.ts]

- `edit` updates the note at once, with the current time as its modification time, and calls `save`. The list shows the new excerpt, and the edited note moves to the top.
- `save` is es-toolkit's [`debounce`](https://es-toolkit.dev/reference/function/debounce.html) of a function that writes every note whose text differs from `saved`, the text of each note as the app last read or wrote it. Each call restarts its 400-millisecond timer, so a burst of typing becomes one save after the last change.
- `write` records the text in `saved` before the write starts, and keeps the promise of each note's latest write in `writes`. chokidar's watcher reports each file added, changed or removed in the folder ([API](https://github.com/paulmillr/chokidar#api)), and `refresh` rereads it and compares its text with `saved`. The same text is the app's own save, or no change at all, and the note stays as it is. Any other text came from another program: it replaces the note, the open editor shows it, and `saved` takes it.
- On a slow disk, a save can still be under way when the watcher reports the one before it, and the file then holds older text than `saved`. `refresh` waits for the note's latest write before it reads the file, and stops if another write has started since, which the watcher will report in turn. Without this, the older text would replace what the user has typed.
- When the note also has edits still waiting to be saved, the file wins, and `onReplaced` tells the user that their unsaved edits were replaced. The waiting save then finds the note's text equal to `saved`, so it doesn't write over the other program's change.
- The folder's abort signal closes the watcher. Closing first calls `flush`, which runs a save still waiting out its delay at once. When the window closes, the app writes the last edits, and the Node process exits once they finish; an open watcher would keep it running. See [Ending work on unmount](/guide/application-lifecycle#ending-work-on-unmount).
- A failed write calls `onSaveError`, once until one of the note's saves succeeds. A watcher that fails, such as when the system runs out of file watches or the folder loses its read permission, shows the error page from [Wait for the folder](/tutorial/the-notes-folder#wait-for-the-folder). A note that can't be read leaves the list and calls `onReadError`, and the next change to its file rereads it.

## Report a failed save

A toast from `@gtkx/components` names a note that couldn't be saved, couldn't be read, or whose unsaved edits another program replaced; [Toasts](/guide/components#toasts) covers the provider and `useToast`. `ToastProvider` wraps the window's content, and the `ToastOverlay` inside it wraps the navigator, so the toasts show over both panes. `useToast` works only below the provider, so the navigator and the effect that opens the folder move into a `NoteNavigation` component below it, which passes `open` the callbacks that show the toasts:

<<< @/figures/tutorial/saving-and-watching/src/app.tsx{1,10,18-91,106-110} [src/app.tsx]

- `timeout: 0` keeps the toast until the user dismisses it ([`timeout`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/property.Toast.timeout.html)), so the message isn't missed while typing.
- `useMarkup: false` shows the title as written. Adwaita reads toast titles as Pango markup by default, and a note's name can contain `&` or `<`.
- The store keeps the callbacks for as long as the folder stays open. [`useEffectEvent`](https://react.dev/reference/react/useEffectEvent) makes `showSaveError`, `showReplaced` and `showReadError` read the current `t` and `show` whenever they run, without making them dependencies of the effect, which would reopen the folder when they change. <span v-pre>`{{name}}`</span> inserts the note's name; see [Internationalization](/guide/internationalization).

## Run it

Save the files. The new imports restart the app. Open a note and type: about half a second after the last keystroke, its file in the notes folder holds the new text, and the note moves to the top of the list.

Add, change or delete a `.md` file in the folder from another program, and the list follows. Changing the open note's file updates the editor, and deleting it shows Note Not Found.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-saving-and-watching-light.png" width="720" height="480" loading="lazy" alt="The Notes window with Website relaunch open in the editor and a new note, Groceries, at the top of the sidebar list above the five earlier notes." />
    <img class="result-dark" src="/figures/tutorial-saving-and-watching-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with Website relaunch open in the editor and a new note, Groceries, at the top of the sidebar list above the five earlier notes." />
    <figcaption>Captured from <a href="#report-a-failed-save"><code>src/app.tsx</code></a> above, after opening Website relaunch and writing <code>Groceries.md</code> into the notes folder from outside the app.</figcaption>
</figure>
