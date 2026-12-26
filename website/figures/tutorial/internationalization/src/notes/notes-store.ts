import { watch } from "chokidar";
import { debounce, type DebouncedFunction } from "es-toolkit";
import { basename, dirname } from "node:path";
import { use } from "react";
import { create } from "zustand";
import {
    createNote,
    noteName,
    readNote,
    readNotes,
    renameNote,
    trashNote,
    writeNote,
} from "./files.js";
import { type Note, toNote } from "./note.js";

const SAVE_DELAY_MS = 400;

type NoteMap = ReadonlyMap<string, Note>;

type OpenFolder = {
    path: string;
    signal: AbortSignal;
    saved: Map<string, string>;
    save: DebouncedFunction<() => void>;
    settle: (name: string) => Promise<void>;
};

type FolderEvents = {
    onSaveError: (name: string) => void;
    onReplaced: (name: string) => void;
    onReadError: (name: string) => void;
};

type NotesState = {
    folder: OpenFolder | null;
    read: Promise<void>;
    notes: NoteMap;
    open: (path: string, events: FolderEvents) => () => void;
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

export const useNotesStore = create<NotesState>()((set, get) => ({
    folder: null,
    read: Promise.resolve(),
    notes: new Map(),
    open: (path, { onSaveError, onReplaced, onReadError }) => {
        const controller = new AbortController();
        const { signal } = controller;
        const saved = new Map<string, string>();
        const writes = new Map<string, Promise<void>>();
        const failing = new Set<string>();
        const unreadable = new Set<string>();

        const write = (name: string, text: string): void => {
            saved.set(name, text);
            const written = writeNote(path, name, text).then(
                () => {
                    failing.delete(name);
                },
                () => {
                    if (saved.get(name) === text) {
                        saved.delete(name);
                    }
                    if (!failing.has(name)) {
                        failing.add(name);
                        onSaveError(name);
                    }
                },
            );
            writes.set(name, written);
        };

        const save = debounce(() => {
            for (const note of get().notes.values()) {
                if (note.text !== saved.get(note.name)) {
                    write(note.name, note.text);
                }
            }
        }, SAVE_DELAY_MS);

        const settle = async (name: string): Promise<void> => {
            save.flush();
            await writes.get(name);
        };

        const refresh = async (name: string): Promise<void> => {
            const lastWrite = writes.get(name);
            await lastWrite;
            const note = await readNote(path, name);
            unreadable.delete(name);
            if (
                signal.aborted ||
                writes.get(name) !== lastWrite ||
                note?.text === saved.get(name)
            ) {
                return;
            }
            const current = get().notes.get(name);
            if (
                current !== undefined &&
                current.text !== saved.get(name) &&
                current.text !== note?.text
            ) {
                onReplaced(name);
            }
            if (note === null) {
                saved.delete(name);
            } else {
                saved.set(name, note.text);
            }
            set((state) => ({ notes: withNote(state.notes, name, note) }));
        };

        const leaveOut = (name: string): void => {
            if (signal.aborted) {
                return;
            }
            saved.delete(name);
            set((state) => ({ notes: withNote(state.notes, name, null) }));
            if (!unreadable.has(name)) {
                unreadable.add(name);
                onReadError(name);
            }
        };

        const reread = (file: string): void => {
            const name = noteName(basename(file));
            if (name !== null) {
                void refresh(name).catch(() => leaveOut(name));
            }
        };

        const failFolder = (error: Error): void => {
            if (signal.aborted) {
                return;
            }
            const read = Promise.reject(error);
            void read.catch(() => undefined);
            set({ read });
        };

        const handleWatchError = (error: NodeJS.ErrnoException): void => {
            const { path: file, syscall } = error;
            if (
                file === undefined ||
                file === path ||
                (syscall === "lstat" && dirname(file) === path)
            ) {
                failFolder(error);
            } else {
                reread(file);
            }
        };

        const load = async (): Promise<void> => {
            const list = await readNotes(path, leaveOut);
            if (signal.aborted) {
                return;
            }
            for (const note of list) {
                saved.set(note.name, note.text);
            }
            set({ notes: new Map(list.map((note) => [note.name, note])) });
            const watcher = watch(path, {
                ignoreInitial: true,
                depth: 0,
                ignored: (file, stats) =>
                    stats?.isFile() === true &&
                    noteName(basename(file)) === null,
            })
                .on("all", (_event, file) => reread(file))
                .on("error", (error) =>
                    handleWatchError(
                        error instanceof Error
                            ? error
                            : new Error(String(error)),
                    ),
                );
            signal.addEventListener("abort", () => void watcher.close());
            await new Promise<void>((resolve) => {
                watcher.on("ready", resolve);
            });
        };

        const read = load();
        void read.catch(() => undefined);
        set({
            folder: { path, signal, saved, save, settle },
            read,
            notes: new Map(),
        });

        return () => {
            save.flush();
            controller.abort();
            set({ folder: null });
        };
    },
    create: async (base, text) => {
        const { path, signal, saved } = currentFolder(get());
        await get().read;
        const name = await createNote(path, base, text);
        saved.set(name, text);
        if (signal.aborted) {
            return null;
        }
        set((state) => ({
            notes: withNote(state.notes, name, toNote(name, text, Date.now())),
        }));

        return name;
    },
    edit: (name, text) => {
        set((state) => ({
            notes: withNote(state.notes, name, toNote(name, text, Date.now())),
        }));
        currentFolder(get()).save();
    },
    rename: async (from, to) => {
        const { path, signal, saved, settle } = currentFolder(get());
        await settle(from);
        await renameNote(path, from, to);
        saved.delete(from);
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
        const { path, signal, saved, settle } = currentFolder(get());
        const text = get().notes.get(name)?.text ?? "";
        await settle(name);
        await trashNote(path, name);
        saved.delete(name);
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

export const useNotes = <T>(select: (state: NotesState) => T): T => {
    use(useNotesStore((state) => state.read));

    return useNotesStore(select);
};
