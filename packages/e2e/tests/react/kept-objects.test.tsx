import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkDirectoryList,
    GtkFileChooserWidget,
    GtkListView,
    GtkLockButton,
    GtkNoSelection,
} from "@gtkx/jsx/gtk";
import { registerClass } from "@gtkx/runtime";
import { getHandle, isNativeHandleAlive, type NativeHandle, t } from "@gtkx/runtime/internal";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRef } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil, handleWitness } from "../helpers/native-utils.js";

type DroppedList = { list: NativeHandle; file: NativeHandle };

const getSelectedModel = t.bind("libgtk-4.so.1", "gtk_no_selection_get_model", [t.object()], t.object());

const witnessList = async (list: NativeHandle, files: Gio.ListModel): Promise<DroppedList> => {
    await waitFor(() => {
        expect(files.getNItems()).toBe(1);
    });

    const file = files.getItem(0);

    if (file === null) {
        throw new Error("Expected a file in the list");
    }

    return { list: handleWitness(list), file: finalizationWitness(file) };
};

const removeElement = async (folder: Gio.File): Promise<DroppedList> => {
    const ref = createRef<Gtk.DirectoryList>();

    const { unmount } = await render(
        <GtkListView model={<GtkNoSelection model={<GtkDirectoryList ref={ref} file={folder} />} />} />,
    );

    if (ref.current === null) {
        throw new Error("Expected a directory list");
    }

    const dropped = await witnessList(getHandle(ref.current), ref.current);
    await unmount();

    return dropped;
};

const collapseRow = async (folder: Gio.File): Promise<DroppedList> => {
    const folders = Gio.ListStore.new(Gio.File);
    folders.append(folder);
    const tree = Gtk.TreeListModel.new(folders, false, false, () => new Gtk.DirectoryList({ file: folder }));
    const row = tree.getRow(0);
    row?.setExpanded(true);
    const files = row?.getChildren();

    if (!(files instanceof Gtk.DirectoryList)) {
        throw new TypeError("Expected a directory list");
    }

    const dropped = await witnessList(getHandle(files), files);
    row?.setExpanded(false);

    return dropped;
};

const dropBuiltList = async (folder: Gio.File): Promise<DroppedList> => {
    const builder = Gtk.Builder.newFromString(
        `<interface>
            <object class="GtkNoSelection" id="files">
                <property name="model">
                    <object class="GtkDirectoryList"><property name="file">${folder.getUri()}</property></object>
                </property>
            </object>
        </interface>`,
        -1,
    );

    const files = builder.getObject("files");

    if (!(files instanceof Gtk.NoSelection)) {
        throw new TypeError("Expected a selection model");
    }

    return witnessList(getSelectedModel(getHandle(files)) as NativeHandle, files);
};

const createPermission = (): AnsweredPermission => {
    const permission = new AnsweredPermission();
    permission.implUpdate(false, true, false);

    return permission;
};

const removeLockButton = async (permission: Gio.Permission, interact: () => Promise<void>): Promise<NativeHandle> => {
    const ref = createRef<Gtk.LockButton>();
    const { rerender } = await render(<GtkLockButton ref={ref} permission={permission} />);

    if (ref.current === null) {
        throw new Error("Expected a lock button");
    }

    const button = finalizationWitness(ref.current);
    await interact();
    await rerender(<GtkBox />);

    return button;
};

const findChooser = (): Gtk.FileChooserWidget => {
    const dialog = Gtk.Window.listToplevels().find((window) => window instanceof Gtk.FileChooserDialog);
    const chooser = dialog?.getContentArea().getFirstChild();

    if (!(chooser instanceof Gtk.FileChooserWidget)) {
        throw new TypeError("Expected an open file chooser dialog");
    }

    return chooser;
};

const removeChooser = async (interact: (chooser: Gtk.FileChooserWidget) => void): Promise<NativeHandle> => {
    const ref = createRef<Gtk.FileChooserWidget>();
    const { rerender } = await render(<GtkFileChooserWidget ref={ref} />);

    if (ref.current === null) {
        throw new Error("Expected a file chooser");
    }

    const chooser = finalizationWitness(ref.current);
    interact(ref.current);
    await rerender(<GtkBox />);

    return chooser;
};

const closeFileDialog = async (interact: (chooser: Gtk.FileChooserWidget) => void): Promise<NativeHandle> => {
    await render(<GtkBox />);
    const cancellable = new Gio.Cancellable();
    const opened = new Gtk.FileDialog().open(null, cancellable);
    const chooser = await waitFor(findChooser);
    const witness = finalizationWitness(chooser);
    interact(chooser);
    cancellable.cancel();
    await expect(opened).rejects.toThrow();

    return witness;
};

const paste = (chooser: Gtk.FileChooserWidget): void => {
    chooser.emit("location-popup-on-paste");
};

class AnsweredPermission extends Gio.Permission {
    requests: Gio.Task[] = [];
    finished: Gio.AsyncResult[] = [];

    override vfuncAcquireAsync(cancellable: Gio.Cancellable | null, callback: Gio.AsyncReadyCallback | null): void {
        this.requests.push(Gio.Task.new(this, cancellable, callback));
    }

    override vfuncAcquireFinish(result: Gio.AsyncResult): boolean {
        this.finished.push(result);

        return result instanceof Gio.Task && result.propagateBoolean();
    }
}

registerClass(AnsweredPermission, { typeName: "GtkxAnsweredPermission" });

it.each([
    ["of a removed element", removeElement],
    ["of a collapsed row", collapseRow],
    ["that GTK built", dropBuiltList],
])("empties and keeps a directory list %s", async (_name, drop) => {
    using folder = mkdtempDisposableSync(join(tmpdir(), "gtkx-kept-list-"));
    writeFileSync(join(folder.path, "report.txt"), "Report");

    const criticals = await collectCriticals(async () => {
        const { list, file } = await drop(Gio.fileNewForPath(folder.path));
        await gcUntil(() => !isNativeHandleAlive(file));
        expect(isNativeHandleAlive(file)).toBe(false);
        expect(isNativeHandleAlive(list)).toBe(true);
    });

    expect(criticals).toEqual([]);
});

it("keeps a removed lock button that was clicked", async () => {
    const permission = createPermission();

    const criticals = await collectCriticals(async () => {
        const button = await removeLockButton(permission, () =>
            userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON)),
        );

        const [request] = permission.requests;
        await gcUntil(() => !isNativeHandleAlive(button), 10);
        expect(isNativeHandleAlive(button)).toBe(true);
        request?.returnBoolean(true);

        await waitFor(() => {
            expect(request?.getCompleted()).toBe(true);
        });
    });

    expect(criticals).toEqual([]);
});

it("releases a removed lock button that was never clicked", async () => {
    const button = await removeLockButton(createPermission(), () => Promise.resolve());
    await gcUntil(() => !isNativeHandleAlive(button));
    expect(isNativeHandleAlive(button)).toBe(false);
});

it.each([
    ["file chooser", removeChooser],
    ["file chooser that a Gtk.FileDialog created", closeFileDialog],
])("keeps a removed %s that was pasted into", async (_name, remove) => {
    const criticals = await collectCriticals(async () => {
        const chooser = await remove(paste);
        await gcUntil(() => !isNativeHandleAlive(chooser), 10);
        expect(isNativeHandleAlive(chooser)).toBe(true);
    });

    expect(criticals).toEqual([]);
});

it.each([
    ["file chooser", removeChooser],
    ["file chooser that a Gtk.FileDialog created", closeFileDialog],
])("releases a removed %s that was never pasted into", async (_name, remove) => {
    const chooser = await remove(() => undefined);
    await gcUntil(() => !isNativeHandleAlive(chooser));
    expect(isNativeHandleAlive(chooser)).toBe(false);
});

describe.runIf(future.v3UseGlitter)("a widget that waits for an answer", () => {
    it.each([
        ["another", createPermission],
        ["no", () => null],
    ])("ends the request of a lock button that has %s permission by then", async (_name, createNext) => {
        const permission = createPermission();
        const { rerender } = await render(<GtkLockButton permission={permission} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON));
        await rerender(<GtkLockButton permission={createNext()} />);
        const [request] = permission.requests;
        request?.returnBoolean(true);

        await waitFor(() => {
            expect(permission.finished).toEqual([request]);
        });
    });

    it("selects a file that is pasted twice into a file chooser", async () => {
        using folder = mkdtempDisposableSync(join(tmpdir(), "gtkx-pasted-file-"));
        const path = join(folder.path, "report.txt");
        writeFileSync(path, "Report");
        const ref = createRef<Gtk.FileChooserWidget>();
        await render(<GtkFileChooserWidget ref={ref} />);
        const chooser = ref.current;

        if (chooser === null) {
            throw new Error("Expected a file chooser");
        }

        chooser.getClipboard().set(Gio.fileNewForPath(path).getUri());
        paste(chooser);
        paste(chooser);

        await waitFor(() => {
            expect(chooser.getFile()?.getPath()).toBe(path);
        });
    });
});
