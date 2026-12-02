import { watch } from "node:fs";
import { use } from "react";
import { create } from "zustand";
import { createNote, noteName, readNote, readNotes } from "./files.js";
import { type Note, toNote } from "./note.js";
import { NoteSaver } from "./note-saver.js";

type NoteMap = ReadonlyMap<string, Note>;

type OpenFolder = { path: string; saver: NoteSaver };

type NotesState = {
    folder: OpenFolder | null;
    read: Promise<void>;
    notes: NoteMap;
    open: (path: string, onSaveError: (name: string) => void) => () => void;
    create: (name: string, text: string) => Promise<string>;
    edit: (name: string, text: string) => void;
};

const withNote = (notes: NoteMap, name: string, note: Note | null): NoteMap => {
    const next = new Map(notes);
    if (note === null) {
        next.delete(name);
    } else {
        next.set(name, note);
    }

    return next;
};

const currentFolder = ({ folder }: NotesState): OpenFolder => {
    if (folder === null) {
        throw new Error("No notes folder is open");
    }

    return folder;
};

const useNotesStore = create<NotesState>()((set, get) => ({
    folder: null,
    read: Promise.resolve(),
    notes: new Map(),
    open: (path, onSaveError) => {
        const controller = new AbortController();
        const { signal } = controller;
        const saver = new NoteSaver(path, onSaveError);

        const refresh = async (name: string): Promise<void> => {
            const note = await readNote(path, name);
            const isOwnWrite =
                note !== null && saver.isOwnWrite(name, note.text);
            if (signal.aborted || saver.isPending(name) || isOwnWrite) {
                return;
            }
            set((state) => ({ notes: withNote(state.notes, name, note) }));
        };

        const load = async (): Promise<void> => {
            const list = await readNotes(path);
            if (signal.aborted) {
                return;
            }
            watch(path, { signal }, (_event, fileName) => {
                const name = fileName === null ? null : noteName(fileName);
                if (name !== null) {
                    void refresh(name);
                }
            });
            set({ notes: new Map(list.map((note) => [note.name, note])) });
        };

        set({ folder: { path, saver }, read: load(), notes: new Map() });

        return () => {
            controller.abort();
            saver.flushAll();
            set({ folder: null });
        };
    },
    create: async (base, text) => {
        const { path, saver } = currentFolder(get());
        await get().read;
        const name = await createNote(path, base, text);
        saver.remember(name, text);
        set((state) => ({
            notes: withNote(state.notes, name, toNote(name, text, Date.now())),
        }));

        return name;
    },
    edit: (name, text) => {
        currentFolder(get()).saver.schedule(name, text);
        set((state) => ({
            notes: withNote(state.notes, name, toNote(name, text, Date.now())),
        }));
    },
}));

const useNotes = <T>(select: (state: NotesState) => T): T => {
    use(useNotesStore((state) => state.read));

    return useNotesStore(select);
};

export { useNotes, useNotesStore };
