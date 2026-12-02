import { useToast } from "@gtkx/components";
import { useTranslation } from "@gtkx/i18n";
import { type BirpcReturn, createBirpc } from "birpc";
import { Worker } from "node:worker_threads";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Note } from "../notes/note.js";
import type { IndexedNote, SearchFunctions } from "./search-worker.js";

type SearchWorker = {
    rpc: BirpcReturn<SearchFunctions>;
    indexed: Map<string, string>;
};

const useSearchWorker = (
    notes: ReadonlyMap<string, Note>,
    query: string,
): ReadonlySet<string> | null => {
    const { t } = useTranslation();
    const { show } = useToast();
    const worker = useRef<SearchWorker | null>(null);
    const [result, setResult] = useState<ReadonlySet<string> | null>(null);
    const showSearchError = useEffectEvent(() => {
        show({ title: t("Couldn’t search the notes"), timeout: 0 });
    });

    useEffect(() => {
        const thread = new Worker(
            new URL("./search-worker.ts", import.meta.url),
        );
        const rpc = createBirpc<SearchFunctions>(
            {},
            {
                post: (data) => thread.postMessage(data),
                on: (listener) => thread.on("message", listener),
                off: (listener) => thread.off("message", listener),
            },
        );
        thread.on("error", (error) =>
            rpc.$close(
                new Error("The search worker stopped", { cause: error }),
            ),
        );
        worker.current = { rpc, indexed: new Map() };

        return () => {
            worker.current = null;
            rpc.$close();
            void thread.terminate();
        };
    }, []);

    useEffect(() => {
        const current = worker.current;
        if (current === null) {
            return;
        }
        const { rpc, indexed } = current;
        const fail = (): void => {
            if (worker.current === current) {
                worker.current = null;
                setResult(null);
                showSearchError();
            }
        };
        const changed: IndexedNote[] = [...notes.values()]
            .filter((note) => indexed.get(note.name) !== note.text)
            .map(({ name, text }) => ({ name, text }));
        const removed = [...indexed.keys()].filter((name) => !notes.has(name));
        for (const name of removed) {
            indexed.delete(name);
        }
        for (const note of changed) {
            indexed.set(note.name, note.text);
        }
        if (changed.length > 0 || removed.length > 0) {
            void rpc.update(changed, removed).catch(fail);
        }
        if (query === "") {
            return;
        }
        let latest = true;
        void rpc.search(query).then((names) => {
            if (latest) {
                setResult(new Set(names));
            }
        }, fail);

        return () => {
            latest = false;
        };
    }, [notes, query]);

    return query === "" ? null : result;
};

export { useSearchWorker };
