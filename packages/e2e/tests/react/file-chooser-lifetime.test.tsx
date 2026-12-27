import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkFileChooserDialog, GtkFileChooserWidget } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { render, screen, waitFor } from "@gtkx/testing";
import { expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const createFolder = () => {
    const folder = mkdtempDisposableSync(join(tmpdir(), "gtkx-file-chooser-"));
    writeFileSync(join(folder.path, "report.txt"), "Report");

    return folder;
};

const findDialog = (): Gtk.FileChooserDialog => {
    const dialog = Gtk.Window.listToplevels().find((window) => window instanceof Gtk.FileChooserDialog);

    if (dialog === undefined) {
        throw new Error("Expected an open file chooser dialog");
    }

    return dialog;
};

/** Reaches the list of files from the focus, which GTK gives to the list, and not through the chooser around it. */
const findFocusedFiles = async (): Promise<Gtk.ListView> =>
    waitFor(() => {
        const focus = findDialog().getFocus();

        if (!(focus instanceof Gtk.ListView)) {
            throw new TypeError("Expected the focus in the list of files");
        }

        expect(focus.getModel()?.getNItems()).toBe(1);

        return focus;
    });

const expectEmptied = async (files: Gtk.ListView, close: () => Promise<void>): Promise<void> => {
    const criticals = await collectCriticals(async () => {
        await close();
        await gcUntil(() => files.getModel()?.getNItems() === 0);
    });

    expect(files.getModel()?.getNItems()).toBe(0);
    expect(criticals).toEqual([]);
};

it("empties the list of a removed file chooser that is still referenced", async () => {
    using folder = createFolder();
    const held: { chooser?: NativeHandle } = {};
    const onRef = (chooser: Gtk.FileChooserWidget | null): void => {
        if (chooser !== null) {
            chooser.setCurrentFolder(Gio.fileNewForPath(folder.path));
            held.chooser = finalizationWitness(chooser);
        }
    };
    const { rerender } = await render(<GtkFileChooserWidget ref={onRef} />);
    const files = screen.getByRole(Gtk.AccessibleRole.TREE_GRID, { as: Gtk.ColumnView, hidden: true });
    await waitFor(() => {
        expect(files.getModel()?.getNItems()).toBe(1);
    });

    const criticals = await collectCriticals(async () => {
        await rerender(<GtkBox />);
        await gcUntil(() => held.chooser !== undefined && !isNativeHandleAlive(held.chooser));
    });

    expect(files.getModel()?.getNItems()).toBe(0);
    expect(criticals).toEqual([]);
});

it("empties the list of a removed file chooser dialog that was reached from its focus", async () => {
    using folder = createFolder();
    const onRef = (dialog: Gtk.FileChooserDialog | null): void => {
        dialog?.setCurrentFolder(Gio.fileNewForPath(folder.path));
    };
    const { rerender } = await render(<GtkFileChooserDialog ref={onRef} />);
    const files = await findFocusedFiles();

    await expectEmptied(files, async () => rerender(<GtkBox />));
});

it("empties the list of a closed Gtk.FileDialog that was reached from its focus", async () => {
    using folder = createFolder();
    await render(<GtkBox />);
    const cancellable = new Gio.Cancellable();
    const dialog = new Gtk.FileDialog({ initialFolder: Gio.fileNewForPath(folder.path) });
    const opened = dialog.open(null, cancellable);
    const files = await findFocusedFiles();

    await expectEmptied(files, async () => {
        cancellable.cancel();
        await expect(opened).rejects.toThrow();
    });
});
