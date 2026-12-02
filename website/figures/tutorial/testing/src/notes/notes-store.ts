import { watch } from "node:fs";
import { use } from "react";
import { create } from "zustand";
import {
    createNote,
    noteName,
    readNote,
    readNotes,
    renameNote,
    trashNote,
} from "./files.js";
import { type Note, toNote } from "./note.js";
import { NoteSaver } from "./note-saver.js";

type NoteMap = ReadonlyMap<string, Note>;

type OpenFolder = { path: string; saver: NoteSaver; signal: AbortSignal };

type NotesState = {
    folder: OpenFolder | null;
    read: Promise<void>;
    notes: NoteMap;
    open: (path: string, onSaveError: (name: string) => void) => () => void;
    create: (name: string, text: string) => Promise<string | null>;
    edit: (name: string, text: string) => void;
    rename: (from: string, to: string) => Promise<string | null>;
    trash: (name: string) => Promise<() => Promise<string | null>>;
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

        set({
            folder: { path, saver, signal },
            read: load(),
            notes: new Map(),
        });

        return () => {
            controller.abort();
            saver.flushAll();
            set({ folder: null });
        };
    },
    create: async (base, text) => {
        const { path, saver, signal } = currentFolder(get());
        await get().read;
        const name = await createNote(path, base, text);
        saver.remember(name, text);
        if (signal.aborted) {
            return null;
        }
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
    rename: async (from, to) => {
        const { path, saver, signal } = currentFolder(get());
        await saver.settle(from);
        await renameNote(path, from, to);
        saver.forget(from);
        if (signal.aborted) {
            return null;
        }
        set((state) => {
            const note = state.notes.get(from);
            const notes = withNote(state.notes, from, null);

            return {
                notes:
                    note === undefined
                        ? notes
                        : withNote(notes, to, { ...note, name: to }),
            };
        });

        return to;
    },
    trash: async (name) => {
        const { path, saver, signal } = currentFolder(get());
        const text = get().notes.get(name)?.text ?? "";
        await saver.settle(name);
        await trashNote(path, name);
        saver.forget(name);
        if (!signal.aborted) {
            set((state) => ({ notes: withNote(state.notes, name, null) }));
        }

        return async () => {
            if (!signal.aborted) {
                return get().create(name, text);
            }
            await createNote(path, name, text);

            return null;
        };
    },
}));

const useNotes = <T>(select: (state: NotesState) => T): T => {
    use(useNotesStore((state) => state.read));

    return useNotesStore(select);
};

export { useNotes, useNotesStore };
