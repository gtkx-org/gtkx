---
description: "Index notes with MiniSearch in a Node worker thread and search them from the sidebar."
---

# Search in a Worker

Index the full text of every note with MiniSearch in a worker thread, so searching never blocks the window.

## Build the index in a worker

Your JavaScript runs on the same thread as GTK's main loop, so while it computes, the window can't redraw or take input. Indexing a few notes takes no time, but a folder of several thousand would freeze the window until indexing finished. [MiniSearch](https://lucaong.github.io/minisearch/) builds a full-text index in memory, and a [Node worker thread](https://nodejs.org/api/worker_threads.html) runs it beside the main thread. The two threads talk only through messages, and [birpc](https://github.com/antfu-collective/birpc) turns those messages into function calls that return promises. Install both; they ship their own types:

```sh
npm install birpc minisearch
```

The worker, in a new file `src/search/search-worker.ts`, holds the index and answers calls from the main thread:

<<< @/figures/tutorial/search-in-a-worker/src/search/search-worker.ts [src/search/search-worker.ts]

- `searchFunctions` holds the functions the main thread can call. `update` takes the notes that changed and the names of those that were removed. [`discardAll`](https://lucaong.github.io/minisearch/classes/MiniSearch.MiniSearch.html#discardAll) drops the removed notes, [`replace`](https://lucaong.github.io/minisearch/classes/MiniSearch.MiniSearch.html#replace) swaps in the new version of a note the index already holds, and `add` indexes a new one. `replace` needs the old version and `add` rejects a second document with the same ID, so `has` picks between them.
- `search` returns the names of the notes that match the query.
- `createBirpc` runs the function each call from `parentPort` names, and posts its result, or the error it throws, back to the main thread. `SearchFunctions` exports the functions' type for the main thread.
- `idField: "name"` makes the note name the document ID; names are unique because they are file names. `prefix: true` lets "kick" find "kickoff", and `fuzzy: 0.2` allows an edit distance of a fifth of each word's length, rounded, so "kikoff" finds it too. See MiniSearch's [search options](https://lucaong.github.io/minisearch/types/MiniSearch.SearchOptions.html).
- `parentPort` is `null` outside a worker, so importing the file on the main thread by mistake fails at once.

A worker can't use GTK, since only the main thread owns GTKX's GLib integration; this one needs only MiniSearch and Node. [Workers and Helper Processes](/guide/workers) explains how `gtkx dev`, Vitest and `gtkx build` load a worker file and which syntax it can use.

## Talk to the worker

`useSearchWorker`, in `src/search/use-search-worker.ts`, owns the worker and searches it from React:

<<< @/figures/tutorial/search-in-a-worker/src/search/use-search-worker.ts [src/search/use-search-worker.ts]

- The first effect starts a worker when the screen mounts and terminates it when the screen unmounts. `createBirpc` takes the main thread's own functions, none here, and `post`, `on` and `off` connect it to the worker's messages. The `rpc` it returns has an `update` and a `search` that post a call and return a promise of the answer.
- `createBirpc<SearchFunctions>` types those calls from the worker's functions. The file imports `SearchFunctions` with `import type`, which is removed when the file is compiled, so the main thread never loads the worker's module. `gtkx build` bundles the worker because `new Worker` names its source file directly.
- `indexed` keeps the text last sent for each note. The second effect runs whenever the notes or the query change: it sends only the notes whose text differs and the names that disappeared, so after a save the worker re-indexes one note rather than the folder, and then it searches if the query isn't empty. The worker answers calls in the order they arrive, so a search always sees the update sent before it.
- When the query or the notes change before an answer arrives, the effect's cleanup sets `latest` to `false`, so a late answer never replaces the results of a newer query. The hook returns the set of matching names, or `null` while the query is empty, which means "show every note".
- A worker that throws an uncaught error emits `error`, which closes `rpc` with that error: the calls still waiting reject, and so does every later one. `fail` handles a rejected call. It stops using the worker, clears the results so the list shows every note, and shows a toast that search stopped working. Unmounting closes `rpc` too, but by then `worker.current` no longer holds that worker, so `fail` ignores the rejections.
- [Fast Refresh](/tutorial/fast-refresh) runs a component's effects again after an edit, so it terminates the worker and starts a new one, which receives every note. An edit to `search-worker.ts` restarts the app instead, since Fast Refresh only reaches the main thread.

## The search entry

`src/components/notes-screen.tsx` puts a `GtkSearchEntry` above the list:

<<< @/figures/tutorial/search-in-a-worker/src/components/notes-screen.tsx{6-15,17,21,46-64,72-74,87-89,92-106,108-141} [src/components/notes-screen.tsx]

- The entry emits [`search-changed`](https://docs.gtk.org/gtk4/signal.SearchEntry.search-changed.html) once typing pauses for 150 milliseconds rather than on every key, so `query` and the worker see one query per pause. `onSearchChanged` stores the entry's text, trimmed before it reaches the hook.
- Escape emits [`stop-search`](https://docs.gtk.org/gtk4/signal.SearchEntry.stop-search.html), and `onStopSearch` empties the query. The `text` prop then clears the entry; GTKX writes it only when it differs from the entry's text, so typing never fights it ([The JSX prop model](/guide/jsx-elements#the-jsx-prop-model)).
- `accessibleLabel` names the entry for screen readers and for tests, which find it by that name in [Test the App](/tutorial/testing).
- The list keeps only the notes in the matches, still newest first, and a status page replaces it when none match.

## Focus search with Ctrl+F

`FocusShortcut`, above `NotesScreen`, is a `GtkShortcutController` in the sidebar box's `controllers` prop. Its `GLOBAL` scope handles Ctrl+F anywhere in the window, not only while the sidebar has focus. The callback needs the entry widget, so the entry's `ref` puts it in `searchEntry`, a ref object from [`useRef`](https://react.dev/reference/react/useRef), and the callback reads `searchEntry.current` when the shortcut fires. Nothing on screen depends on the entry, so it doesn't belong in state, which would render the screen again once the entry exists. The callback returns whether `grabFocus` succeeded; `false`, before the entry exists or when it can't take focus, leaves the key to other handlers. See [Shortcuts without an action](/guide/actions#shortcuts-without-an-action).

## Run it

Type "kickoff" in the search entry. The list narrows to the two notes whose text mentions it, Website relaunch and Meeting notes. Type something no note contains to see the status page, then press Escape to clear the search.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-search-in-a-worker-light.png" width="720" height="480" loading="lazy" alt="The Notes window with kickoff typed in the search entry above the sidebar, which lists only Website relaunch and Meeting notes." />
    <img class="result-dark" src="/figures/tutorial-search-in-a-worker-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with kickoff typed in the search entry above the sidebar, which lists only Website relaunch and Meeting notes." />
    <figcaption>Captured from <a href="#the-search-entry"><code>src/components/notes-screen.tsx</code></a> above, after typing kickoff in the search entry.</figcaption>
</figure>
