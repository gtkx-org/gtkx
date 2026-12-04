---
description: "Index notes with MiniSearch in a Node worker thread and search them from the sidebar."
---

# Search in a Worker

Index the full text of every note with MiniSearch in a worker thread, so searching never blocks the window.

## Build the index in a worker

[MiniSearch](https://lucaong.github.io/minisearch/) builds a full-text index in memory, and a [Node worker thread](https://nodejs.org/api/worker_threads.html) runs it beside the main thread. The two threads talk only through messages, and [birpc](https://github.com/antfu-collective/birpc) turns those messages into function calls that return promises. Install both; they ship their own types:

```sh
npm install birpc minisearch
```

The worker, in a new file `src/search/search-worker.ts`, holds the index and answers calls from the main thread:

<<< @/figures/tutorial/search-in-a-worker/src/search/search-worker.ts [src/search/search-worker.ts]

- `searchFunctions` holds the functions the main thread can call. `update` takes the notes that changed and the names of those that were removed, and adds, replaces or drops them in the index. `search` returns the names of the notes that match the query.
- `createBirpc` runs each call that arrives through `parentPort` and posts back its result or error. `SearchFunctions` exports the functions' type for the main thread.
- The options make the note name the document ID, since file names are unique, and let "kick" and "kikoff" find "kickoff"; see MiniSearch's [search options](https://lucaong.github.io/minisearch/types/MiniSearch.SearchOptions.html).

A worker can't use GTK, since only the main thread owns GTKX's GLib integration; this one needs only MiniSearch and Node. [Workers and Helper Processes](/guide/workers) explains how `gtkx dev`, Vitest and `gtkx build` load a worker file and which syntax it can use.

## Talk to the worker

`useSearchWorker`, in `src/search/use-search-worker.ts`, owns the worker and searches it from React:

<<< @/figures/tutorial/search-in-a-worker/src/search/use-search-worker.ts [src/search/use-search-worker.ts]

- The first effect starts a worker when the screen mounts and terminates it when the screen unmounts. `createBirpc` connects to the worker's messages through `post`, `on` and `off`, and returns an `rpc` whose `update` and `search` post a call and return a promise of the answer.
- `createBirpc<SearchFunctions>` types those calls from the worker's functions. The file imports `SearchFunctions` with `import type`, which is removed when the file is compiled, so the main thread never loads the worker's module.
- `indexed` keeps the text last sent for each note. The second effect runs whenever the notes or the query change: it sends only the notes whose text differs and the names that disappeared, so after a save the worker re-indexes one note rather than the folder, and then it searches if the query isn't empty.
- The hook returns the set of matching names, or `null` while the query is empty, which means "show every note". The effect's cleanup sets `latest` to `false`, so an answer that arrives after the query or the notes changed is dropped.
- When a call fails, such as after the worker throws, `fail` stops using the worker, shows every note again, and shows a toast that search stopped working.

## The search entry

`src/screens/notes-screen.tsx` puts a `GtkSearchEntry` above the list:

<<< @/figures/tutorial/search-in-a-worker/src/screens/notes-screen.tsx{6-16,18,22,47-65,85-87,107-109,112-126,128-161} [src/screens/notes-screen.tsx]

- The entry emits [`search-changed`](https://docs.gtk.org/gtk4/signal.SearchEntry.search-changed.html) once typing pauses for 150 milliseconds rather than on every key, so `query` and the worker see one query per pause. `onSearchChanged` stores the entry's text, trimmed before it reaches the hook.
- Escape emits [`stop-search`](https://docs.gtk.org/gtk4/signal.SearchEntry.stop-search.html), and `onStopSearch` empties the query.
- `accessibleLabel` names the entry for screen readers and for tests, which find it by that name in [Test the App](/tutorial/testing).
- The list keeps only the notes in the matches, still newest first, and a status page replaces it when none match.

## Focus search with Ctrl+F

`FocusShortcut`, above `NotesScreen`, is a `GtkShortcutController` in the sidebar box's `controllers` prop. Its `GLOBAL` scope handles Ctrl+F anywhere in the window, not only while the sidebar has focus. The callback needs the entry widget, so the entry's `ref` puts it in `searchEntry`, a ref object from [`useRef`](https://react.dev/reference/react/useRef), and the callback reads `searchEntry.current` when the shortcut fires. The callback returns whether `grabFocus` succeeded; `false`, before the entry exists or when it can't take focus, leaves the key to other handlers. See [Shortcuts without an action](/guide/actions#shortcuts-without-an-action).

The shortcuts dialog from [Keyboard shortcuts](/tutorial/actions-menus-shortcuts#keyboard-shortcuts) lists the key. Ctrl+F belongs to no action, so its item names the keys with `accelerator`:

<<< @/figures/tutorial/search-in-a-worker/src/dialogs/shortcuts.tsx{25-28} [src/dialogs/shortcuts.tsx]

## Run it

Type "kickoff" in the search entry. The list narrows to the two notes whose text mentions it, Website relaunch and Meeting notes. Type something no note contains to see the status page, then press Escape to clear the search.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-search-in-a-worker-light.png" width="720" height="480" loading="lazy" alt="The Notes window with kickoff typed in the search entry above the sidebar, which lists only Website relaunch and Meeting notes." />
    <img class="result-dark" src="/figures/tutorial-search-in-a-worker-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with kickoff typed in the search entry above the sidebar, which lists only Website relaunch and Meeting notes." />
    <figcaption>Captured from <a href="#the-search-entry"><code>src/screens/notes-screen.tsx</code></a> above, after typing kickoff in the search entry.</figcaption>
</figure>
