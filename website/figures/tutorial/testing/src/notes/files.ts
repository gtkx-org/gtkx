import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import {
    access,
    constants,
    mkdir,
    readdir,
    readFile,
    rename,
    stat,
    writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import writeFileAtomic from "write-file-atomic";
import { type Note, toNote } from "./note.js";

const EXTENSION = ".md";
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export const defaultFolder = (): string =>
    join(
        GLib.getUserSpecialDir(GLib.UserDirectory.DIRECTORY_DOCUMENTS) ??
            GLib.getHomeDir(),
        "Notes",
    );

export const displayFolder = (path: string): string => {
    const home = GLib.getHomeDir();

    return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
};

export const noteName = (fileName: string): string | null =>
    fileName.endsWith(EXTENSION) && !fileName.startsWith(".")
        ? fileName.slice(0, -EXTENSION.length)
        : null;

export const linkedNoteName = (uri: string): string | null => {
    const fileName =
        GLib.Uri.peekScheme(uri) === null
            ? GLib.Uri.unescapeString(uri, "/")
            : null;

    return fileName === null || fileName.includes("/")
        ? null
        : noteName(fileName);
};

const notePath = (folder: string, name: string): string =>
    join(folder, `${name}${EXTENSION}`);

const isMissing = (error: unknown): boolean =>
    error instanceof Error && "code" in error && error.code === "ENOENT";

export const readNote = async (
    folder: string,
    name: string,
): Promise<Note | null> => {
    const path = notePath(folder, name);
    try {
        const info = await stat(path);
        if (!info.isFile()) {
            return null;
        }

        const text = decoder.decode(await readFile(path));
        if (text.includes("\0")) {
            throw new Error(`${name} is not a text file`);
        }

        return toNote(name, text, info.mtimeMs);
    } catch (error) {
        if (isMissing(error)) {
            return null;
        }

        throw error;
    }
};

export const readNotes = async (
    folder: string,
    onReadError: (name: string) => void,
): Promise<Note[]> => {
    await mkdir(folder, { recursive: true });
    await access(folder, constants.X_OK);
    const names = (await readdir(folder))
        .map(noteName)
        .filter((name) => name !== null);
    const notes = await Promise.all(
        names.map((name) =>
            readNote(folder, name).catch(() => {
                onReadError(name);

                return null;
            }),
        ),
    );

    return notes.filter((note) => note !== null);
};

export const writeNote = (
    folder: string,
    name: string,
    text: string,
): Promise<void> => writeFileAtomic(notePath(folder, name), text);

const exists = async (path: string): Promise<boolean> => {
    try {
        await access(path);

        return true;
    } catch (error) {
        if (isMissing(error)) {
            return false;
        }

        throw error;
    }
};

export const renameNote = async (
    folder: string,
    from: string,
    to: string,
): Promise<void> => {
    const target = notePath(folder, to);
    if (await exists(target)) {
        throw new Error(`${target} already exists`);
    }
    await rename(notePath(folder, from), target);
};

export const trashNote = async (
    folder: string,
    name: string,
): Promise<void> => {
    await Gio.File.newForPath(notePath(folder, name)).trashAsync(
        GLib.PRIORITY_DEFAULT,
    );
};

export const isValidName = (name: string): boolean =>
    name.trim() === name &&
    name !== "" &&
    !name.startsWith(".") &&
    !name.includes("/");

const isTaken = (error: unknown): boolean =>
    error instanceof Error && "code" in error && error.code === "EEXIST";

export const createNote = async (
    folder: string,
    base: string,
    text: string,
): Promise<string> => {
    for (let number = 1; ; number++) {
        const name = number === 1 ? base : `${base} ${number}`;
        try {
            await writeFile(notePath(folder, name), text, { flag: "wx" });

            return name;
        } catch (error) {
            if (!isTaken(error)) {
                throw error;
            }
        }
    }
};
