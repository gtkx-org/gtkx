import { use } from "react";
import { create } from "zustand";
import { readNotes } from "./files.js";
import type { Note } from "./note.js";

type NoteMap = ReadonlyMap<string, Note>;

type OpenFolder = { path: string };

type NotesState = {
    folder: OpenFolder | null;
    read: Promise<void>;
    notes: NoteMap;
    open: (path: string) => () => void;
};

const useNotesStore = create<NotesState>()((set) => ({
    folder: null,
    read: Promise.resolve(),
    notes: new Map(),
    open: (path) => {
        const controller = new AbortController();

        const load = async (): Promise<void> => {
            const list = await readNotes(path);
            if (!controller.signal.aborted) {
                set({ notes: new Map(list.map((note) => [note.name, note])) });
            }
        };

        set({ folder: { path }, read: load(), notes: new Map() });

        return () => {
            controller.abort();
            set({ folder: null });
        };
    },
}));

const useNotes = <T>(select: (state: NotesState) => T): T => {
    use(useNotesStore((state) => state.read));

    return useNotesStore(select);
};

export { useNotes, useNotesStore };
