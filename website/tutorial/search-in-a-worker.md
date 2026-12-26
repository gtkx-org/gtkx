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

- `searchFunctions` holds the functions the main thread can call, and `createBirpc` runs them.
- The options make the note name the document ID, since file names are unique, and let "kick" and "kikoff" find "kickoff"; see MiniSearch's [search options](https://lucaong.github.io/minisearch/types/MiniSearch.SearchOptions.html).

A worker can't use GTK, and this one needs only MiniSearch and Node; see [Workers and Helper Processes](/guide/workers).

## Talk to the worker

`useSearchWorker`, in `src/search/use-search-worker.ts`, owns the worker and searches it from React:

<<< @/figures/tutorial/search-in-a-worker/src/search/use-search-worker.ts [src/search/use-search-worker.ts]

The first effect starts the worker and terminates it on unmount. The second sends only the notes whose text changed, then searches. The hook returns the matching names, or `null` while the query is empty. When a call fails, it shows every note and a toast.

## The search entry

`src/screens/notes-screen.tsx` puts a `GtkSearchEntry` above the list:

<<< @/figures/tutorial/search-in-a-worker/src/screens/notes-screen.tsx{6-16,18,22,47-65,85-87,107-109,112-126,128-161} [src/screens/notes-screen.tsx]

- `onChanged` stores the entry's text in `query` on every edit, so the list narrows as you type. Update the text from `onChanged`, not `onSearchChanged`; see [Updating from a handler](/guide/controlled-props#updating-from-a-handler).
- `onStopSearch` empties the query when you press Escape.
- `accessibleLabel` gives the entry its name for screen readers and for the tests of [Test the App](/tutorial/testing).
- The list keeps only the notes in the matches, still newest first, and a status page replaces it when none match.

## Focus search with Ctrl+F

`FocusShortcut`, above `NotesScreen`, is a `GtkShortcutController` in the sidebar box's `controllers` prop. While the list shows, it handles Ctrl+F from anywhere in the window and focuses the entry that `searchEntry` holds; see [Shortcuts without an action](/guide/actions#shortcuts-without-an-action).

The shortcuts dialog from [Keyboard shortcuts](/tutorial/actions-menus-shortcuts#keyboard-shortcuts) lists the key. Ctrl+F belongs to no action, so its item gives the keys with `accelerator`:

<<< @/figures/tutorial/search-in-a-worker/src/dialogs/shortcuts.tsx{25-28} [src/dialogs/shortcuts.tsx]

## Run it

Type "kickoff" in the search entry. The list narrows to the two notes whose text mentions it, Website relaunch and Meeting notes. Type something no note contains to see the status page, then press Escape to clear the search.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-search-in-a-worker-light.png" width="720" height="480" loading="lazy" alt="The Notes window with kickoff typed in the search entry above the sidebar, which lists only Website relaunch and Meeting notes." />
    <img class="result-dark" src="/figures/tutorial-search-in-a-worker-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with kickoff typed in the search entry above the sidebar, which lists only Website relaunch and Meeting notes." />
    <figcaption>Captured from <a href="#the-search-entry"><code>src/screens/notes-screen.tsx</code></a> above, after typing kickoff in the search entry.</figcaption>
</figure>
