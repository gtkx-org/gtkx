import { watch } from "node:fs";
import { create } from "zustand";
import { noteName, readNote, readNotes } from "./files.js";
import { type Note, toNote } from "./note.js";
import { NoteSaver } from "./note-saver.js";

type NoteMap = ReadonlyMap<string, Note>;

type OpenFolder = {
    path: string;
    saver: NoteSaver;
    signal: AbortSignal;
    hold: () => () => void;
};

type NotesState = {
    folder: OpenFolder | null;
    notes: NoteMap | null;
    open: (path: string, onSaveError: (name: string) => void) => () => void;
    edit: (name: string, text: string) => void;
};

const withNote = (
    notes: NoteMap | null,
    name: string,
    note: Note | null,
): NoteMap => {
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
    notes: null,
    open: (path, onSaveError) => {
        const { folder } = get();
        if (folder?.path === path && !folder.signal.aborted) {
            return folder.hold();
        }
        const controller = new AbortController();
        const { signal } = controller;
        const saver = new NoteSaver(path, onSaveError);
        let holds = 0;

        const hold = (): (() => void) => {
            holds += 1;

            return () => {
                holds -= 1;
                queueMicrotask(() => {
                    if (holds === 0) {
                        controller.abort();
                        saver.flushAll();
                    }
                });
            };
        };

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

        set({ folder: { path, saver, signal, hold }, notes: null });
        void load();

        return hold();
    },
    edit: (name, text) => {
        currentFolder(get()).saver.schedule(name, text);
        set((state) => ({
            notes: withNote(state.notes, name, toNote(name, text, Date.now())),
        }));
    },
}));

export { useNotesStore };
