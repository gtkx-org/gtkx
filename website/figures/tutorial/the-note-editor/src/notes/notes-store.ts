import { create } from "zustand";
import { readNotes } from "./files.js";
import type { Note } from "./note.js";

type NoteMap = ReadonlyMap<string, Note>;

type NotesState = {
    notes: NoteMap | null;
    open: (path: string) => () => void;
};

const useNotesStore = create<NotesState>()((set) => ({
    notes: null,
    open: (path) => {
        const controller = new AbortController();

        const load = async (): Promise<void> => {
            const list = await readNotes(path);
            if (!controller.signal.aborted) {
                set({ notes: new Map(list.map((note) => [note.name, note])) });
            }
        };

        void load();

        return () => {
            controller.abort();
            set({ notes: null });
        };
    },
}));

export { useNotesStore };
