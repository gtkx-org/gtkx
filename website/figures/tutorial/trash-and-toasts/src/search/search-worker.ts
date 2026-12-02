import { createBirpc } from "birpc";
import MiniSearch from "minisearch";
import { parentPort } from "node:worker_threads";

type IndexedNote = { name: string; text: string };

if (parentPort === null) {
    throw new Error("search-worker must run in a worker thread");
}
const port = parentPort;

const index = new MiniSearch<IndexedNote>({
    idField: "name",
    fields: ["name", "text"],
    searchOptions: { prefix: true, fuzzy: 0.2 },
});

const searchFunctions = {
    update: (changed: IndexedNote[], removed: string[]): void => {
        index.discardAll(removed);
        for (const note of changed) {
            if (index.has(note.name)) {
                index.replace(note);
            } else {
                index.add(note);
            }
        }
    },
    search: (query: string): string[] =>
        index.search(query).map((result) => String(result.id)),
};

createBirpc(searchFunctions, {
    post: (data) => port.postMessage(data),
    on: (listener) => port.on("message", listener),
});

type SearchFunctions = typeof searchFunctions;

export type { IndexedNote, SearchFunctions };
