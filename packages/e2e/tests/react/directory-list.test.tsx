import type { ReactElement, RefObject } from "react";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkDirectoryList, GtkListView, GtkNoSelection } from "@gtkx/jsx/gtk";
import { render, waitFor } from "@gtkx/testing";
import { mkdtempDisposableSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRef } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";

type FolderList = { files: () => Gio.FileInfo[]; list: Gtk.DirectoryList };

const NAMES = Array.from({ length: 9 }, (_, index) => `report-${String(index)}.txt`);

const createFolder = () => mkdtempDisposableSync(join(tmpdir(), "gtkx-directory-list-"));

const listElement = (ref: RefObject<Gtk.DirectoryList | null>, path: string): ReactElement => (
    <GtkListView
        model={
            <GtkNoSelection
                model={
                    <GtkDirectoryList
                        ref={ref}
                        file={Gio.fileNewForPath(path)}
                        attributes="standard::name,standard::size"
                    />
                }
            />
        }
    />
);

const renderList = async (path: string): Promise<FolderList> => {
    const ref = createRef<Gtk.DirectoryList>();
    await render(listElement(ref, path));
    const list = ref.current;

    if (list === null) {
        throw new Error("Expected a directory list");
    }

    await waitFor(() => {
        expect(list.isLoading()).toBe(false);
    });

    return { list, files: () => [...list].filter((item) => item instanceof Gio.FileInfo) };
};

const getNames = (files: Gio.FileInfo[]): string[] => files.map((file) => file.getName()).toSorted();

const changeWhileFilesAppear = async ({ files, list }: FolderList, path: string, change: () => void): Promise<void> => {
    const { promise, resolve } = Promise.withResolvers<void>();

    const handler = list.connect("items-changed", () => {
        list.disconnect(handler);
        change();
        resolve();
    });

    for (const name of NAMES) {
        writeFileSync(join(path, name), "Report");
    }

    await promise;

    await waitFor(() => {
        expect(list.isLoading()).toBe(false);
    });

    writeFileSync(join(list.getFile()?.getPath() ?? "", "notes.txt"), "Notes");

    await waitFor(() => {
        expect(getNames(files())).toContain("notes.txt");
    });
};

describe.runIf(future.v3UseGlitter)("a directory list", () => {
    it("shows files that are created after one was saved through a temporary file", async () => {
        using folder = createFolder();
        const { files } = await renderList(folder.path);
        writeFileSync(join(folder.path, "notes.txt~"), "Notes");
        renameSync(join(folder.path, "notes.txt~"), join(folder.path, "notes.txt"));
        writeFileSync(join(folder.path, "report.txt"), "Report");

        await waitFor(() => {
            expect(getNames(files())).toEqual(["notes.txt", "report.txt"]);
        });
    });

    it("updates the size of a file that is written", async () => {
        using folder = createFolder();
        writeFileSync(join(folder.path, "app.log"), "");
        const { files } = await renderList(folder.path);
        writeFileSync(join(folder.path, "app.log"), "started");

        await waitFor(
            () => {
                expect(files().map((file) => Number(file.getSize()))).toEqual([7]);
            },
            { timeout: 5000 },
        );
    });

    it("leaves out files that were created in the previous folder", async () => {
        using previous = createFolder();
        using next = createFolder();
        const folderList = await renderList(previous.path);

        await changeWhileFilesAppear(folderList, previous.path, () => {
            folderList.list.setFile(Gio.fileNewForPath(next.path));
        });

        expect(getNames(folderList.files())).toEqual(["notes.txt"]);
    });

    it("lists files once that were created just before its attributes change", async () => {
        using folder = createFolder();
        const folderList = await renderList(folder.path);

        await changeWhileFilesAppear(folderList, folder.path, () => {
            folderList.list.setAttributes("standard::name");
        });

        expect(getNames(folderList.files())).toEqual(["notes.txt", ...NAMES]);
    });
});
