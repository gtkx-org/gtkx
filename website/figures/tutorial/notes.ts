import {
    mkdirSync,
    readFileSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type NoteFile = [name: string, text: string];

const notes: NoteFile[] = [
    "Recipes",
    "Book club",
    "Trip to Lisbon",
    "Meeting notes",
    "Website relaunch",
].map((name) => [
    name,
    readFileSync(new URL(`fixtures/${name}.md`, import.meta.url), "utf8"),
]);

const tags = new Map([
    ["Recipes", "home"],
    ["Book club", "home, reading"],
    ["Trip to Lisbon", "travel"],
    ["Meeting notes", "work"],
    ["Website relaunch", "work"],
]);

const taggedNotes: NoteFile[] = notes.map(([name, text]) => [
    name,
    `---\ntags: [${tags.get(name) ?? ""}]\n---\n${text}`,
]);

const seedNotes = (folder: string, files: NoteFile[] = notes): void => {
    if (!folder.startsWith(tmpdir())) {
        throw new Error(
            `Refusing to seed notes outside ${tmpdir()}: ${folder}`,
        );
    }
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    files.forEach(([name, text], index) => {
        const path = join(folder, `${name}.md`);
        writeFileSync(path, text);
        const time = new Date(Date.UTC(2026, 10, 1 + index, 9));
        utimesSync(path, time, time);
    });
};

export { type NoteFile, seedNotes, taggedNotes };
