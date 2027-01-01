import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

describe.runIf(future.v3UseGlitter)("a GtkPadController", () => {
    it("accepts an action for the dial of a tablet", async () => {
        const pad = Gtk.PadController.new(new Gio.SimpleActionGroup(), null);

        const criticals = await collectCriticals(() => {
            pad.setAction(Gtk.PadActionType.DIAL, 0, -1, "Zoom", "zoom");
        });

        expect(criticals).toEqual([]);
    });
});
