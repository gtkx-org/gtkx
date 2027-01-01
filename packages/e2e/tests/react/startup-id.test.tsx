import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkWindow } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { assert, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

it.each<{ name: string; unset: (window: Gtk.Window) => void }>([
    { name: "setStartupId()", unset: (window) => window.setStartupId(null) },
    {
        name: "the startupId property",
        unset: (window) => {
            window.startupId = null;
        },
    },
    { name: "setProperty()", unset: (window) => window.setProperty("startup-id", null) },
    {
        name: "a GValue",
        unset: (window) => {
            const value = new GObject.Value();
            value.init(GObject.TYPE_STRING);
            window.setProperty("startup-id", value);
        },
    },
])("keeps a window on screen when $name unsets its startup ID", async ({ unset }) => {
    const ref = createRef<Gtk.Window>();
    await render(<GtkWindow ref={ref} startupId="board_TIME100" />, { wrapper: null });
    const { current: window } = ref;
    assert(window !== null);

    const criticals = await collectCriticals(() => {
        unset(window);
        window.setStartupId("archive_TIME200");
    });

    expect(window.getMapped()).toBe(true);
    expect(criticals).toEqual([]);
});
