// The behaviors module imports this module too, so it comes first (#1447).
import { Plot, PlotElement } from "../fixtures/plot.js";
import * as Gtk from "@gtkx/gi/gtk";
import { render, screen } from "@gtkx/testing";
import { expect, it } from "vitest";

it("applies behaviors that a module exports beside its element", async () => {
    await render(
        <PlotElement
            accessibleRole={Gtk.AccessibleRole.IMG}
            accessibleLabel="Visits"
            labels={["Mon", "Tue"]}
            vexpand
        />,
    );

    expect(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Visits", as: Plot }).labels).toEqual(["Mon", "Tue"]);
});
