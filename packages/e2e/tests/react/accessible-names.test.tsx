import type * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkEntry } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { openAccessibilityBus, readAccessibleName } from "../helpers/accessibility-bus.js";

const LabelledButton = () => {
    const [entry, setEntry] = useState<Gtk.Entry | null>(null);

    return (
        <GtkBox>
            <GtkEntry ref={setEntry} text="text" visibility={false} invisibleChar={"*".charCodeAt(0)} />
            <GtkButton iconName="edit-copy-symbolic" accessibleLabelledBy={entry ? [entry] : undefined} />
        </GtkBox>
    );
};

process.env.GTK_A11Y = "atspi";
process.env.AT_SPI_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;

describe.runIf(future.v3UseGlitter)("an accessible name taken from an entry", () => {
    it("holds the text as the entry displays it", async () => {
        const { application } = await openAccessibilityBus();
        await render(<LabelledButton />);
        await expect(readAccessibleName(await application, "button")).resolves.toBe("****");
    });
});
