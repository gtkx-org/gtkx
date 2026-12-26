import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkFileChooserWidget } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { render, screen, waitFor } from "@gtkx/testing";
import { expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

it("empties the list of a removed file chooser that is still referenced", async () => {
    using folder = mkdtempDisposableSync(join(tmpdir(), "gtkx-file-chooser-"));
    writeFileSync(join(folder.path, "report.txt"), "Report");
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
