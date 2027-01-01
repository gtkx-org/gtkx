import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, type GtkButtonProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { beforeAll, describe, expect, it } from "vitest";
import { findAccessiblePath, openAccessibilityBus } from "../helpers/accessibility-bus.js";

class DetachedMarker extends Gtk.Button {
    override vfuncGetAccessibleParent(): Gtk.Accessible | null {
        return null;
    }
}

registerClass(DetachedMarker, { typeName: "GtkxE2eDetachedMarker" });

const Marker = createElementComponent<GtkButtonProps<DetachedMarker>>("GtkxE2eDetachedMarker", DetachedMarker);

process.env.GTK_A11Y = "atspi";
process.env.AT_SPI_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;

describe("a widget whose override returns no accessible parent", () => {
    let findMarker: () => Promise<string | null>;

    beforeAll(async () => {
        const { application } = await openAccessibilityBus();
        findMarker = async () => findAccessiblePath(await application, "button");
    });

    it("stays a child of its parent widget when it is hidden while a screen reader reads it", async () => {
        const marker = createRef<DetachedMarker>();

        const view = (visible: boolean) => (
            <GtkBox>
                <Marker ref={marker} label="Monday" visible={visible} />
            </GtkBox>
        );

        const { rerender } = await render(view(true));

        await waitFor(async () => {
            expect(await findMarker()).not.toBeNull();
        });

        await rerender(view(false));

        await waitFor(async () => {
            expect(await findMarker()).toBeNull();
        });

        expect(marker.current?.getAccessibleParent()).toBe(marker.current?.getParent());
    });
});
