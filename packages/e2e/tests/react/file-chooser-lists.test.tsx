import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkFileChooserWidget } from "@gtkx/jsx/gtk";
import { t } from "@gtkx/runtime/internal";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { closeSync, mkdtempDisposableSync, openSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { gcUntil } from "../helpers/native-utils.js";

const F_SETLEASE = 1024;
const F_WRLCK = 1;
const fcntl = t.bind("libc.so.6", "fcntl", [t.int32, t.int32, t.int32], t.int32);

const whileRecentFileLoads = async (act: () => Promise<void>): Promise<string[]> => {
    const path = join(GLib.getUserDataDir(), "Letter");
    const file = Gio.fileNewForPath(path);
    writeFileSync(path, "Dear reader");

    Gtk.RecentManager.getDefault().addFull(file.getUri(), {
        mimeType: "text/plain",
        appName: "gtkx",
        appExec: "gtkx %u",
    });

    const onRead = vi.fn();
    process.on("SIGIO", onRead);
    const lease = openSync(path, "r");
    expect(fcntl(lease, F_SETLEASE, F_WRLCK)).toBe(0);

    const criticals = await collectCriticals(async () => {
        try {
            await act();
            expect(onRead).toHaveBeenCalled();
        } finally {
            closeSync(lease);
        }

        await file.queryInfoAsync("standard::content-type", Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, null);
    });

    process.off("SIGIO", onRead);

    return criticals;
};

const openDialog = async () => {
    await render(<GtkBox />);
    const cancellable = new Gio.Cancellable();
    const opened = new Gtk.FileDialog().open(null, cancellable);

    await waitFor(() => {
        expect(Gtk.Window.listToplevels().some((window) => window instanceof Gtk.FileChooserDialog)).toBe(true);
    });

    return async (): Promise<void> => {
        cancellable.cancel();
        await expect(opened).rejects.toThrow();
    };
};

it("closes a file chooser while its recent files load", async () => {
    const criticals = await whileRecentFileLoads(async () => {
        const { rerender } = await render(<GtkFileChooserWidget />);
        await rerender(<GtkBox />);
        await gcUntil(() => false, 5);
    });

    expect(criticals).toEqual([]);
});

it("closes a file chooser that shows another folder while its recent files load", async () => {
    using folder = mkdtempDisposableSync(join(tmpdir(), "gtkx-folder-"));
    writeFileSync(join(folder.path, "Report"), "");

    const onRef = (chooser: Gtk.FileChooserWidget | null): void => {
        chooser?.setCurrentFolder(Gio.fileNewForPath(folder.path));
    };

    const criticals = await whileRecentFileLoads(async () => {
        const { rerender } = await render(<GtkFileChooserWidget />);
        await rerender(<GtkFileChooserWidget ref={onRef} />);
        await screen.findByText("Report");
        await rerender(<GtkBox />);
        await gcUntil(() => false, 5);
    });

    expect(criticals).toEqual([]);
});

it("shows the recent files again while they load", async () => {
    const criticals = await whileRecentFileLoads(async () => {
        await render(<GtkFileChooserWidget />);
        await userEvent.click(screen.getByText("Recent"));
    });

    expect(criticals).toEqual([]);
});

it("closes a Gtk.FileDialog while its recent files load", async () => {
    const criticals = await whileRecentFileLoads(async () => {
        const close = await openDialog();
        await close();
        await gcUntil(() => false, 5);
    });

    expect(criticals).toEqual([]);
});
