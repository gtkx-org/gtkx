import * as Gtk from "@gtkx/gi/gtk";
import { expect, it } from "vitest";
import { collectCriticals } from "./criticals.js";

it("collects a critical GTK logs through structured logging", async () => {
    const criticals = await collectCriticals(() => {
        new Gtk.Box().remove(new Gtk.Label());
    });

    expect(criticals).not.toEqual([]);
});
