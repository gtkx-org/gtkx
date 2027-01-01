import * as Gtk from "@gtkx/gi/gtk";
import { GtkDrawingArea } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { assert, expect, it } from "vitest";

it("reads the surrounding text of a focused input method context again and again", async () => {
    const area = createRef<Gtk.DrawingArea>();
    await render(<GtkDrawingArea ref={area} focusable />);
    assert(area.current !== null);
    area.current.grabFocus();
    const context = new Gtk.IMMulticontext();
    context.setClientWidget(area.current);
    context.focusIn();
    context.setSurroundingWithSelection("Café board", -1, 5, 0);

    for (let count = 0; count < 3; count++) {
        expect(context.getSurroundingWithSelection()).toEqual([true, "Café board", 5, 0]);
        expect(context.getSurrounding()).toEqual([true, "Café board", 5]);
    }

    context.setSurroundingWithSelection("Archive", -1, 7, 7);
    expect(context.getSurroundingWithSelection()).toEqual([true, "Archive", 7, 7]);
    context.focusOut();
});
