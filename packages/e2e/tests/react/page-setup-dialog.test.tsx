import * as Gtk from "@gtkx/gi/gtk";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished } from "vitest";

describe.runIf(future.v3UseGlitter)("GTK's page setup dialog", () => {
    it("returns the orientation of the page setup that it gets", () => {
        const setup = Gtk.PageSetup.new();
        setup.setOrientation(Gtk.PageOrientation.LANDSCAPE);
        const dialog = Gtk.PageSetupUnixDialog.new(null, null);

        onTestFinished(() => {
            dialog.destroy();
        });

        dialog.setPageSetup(setup);
        expect(dialog.getPageSetup().getOrientation()).toBe(Gtk.PageOrientation.LANDSCAPE);
    });
});
