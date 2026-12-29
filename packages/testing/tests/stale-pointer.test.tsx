import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkDropTarget, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";
import { withHostWindow } from "./widget-fixtures.js";

describe("windows the pointer never moved onto", () => {
    it.each([
        { case: "", isDroppedFirst: false },
        { case: " after a drop moved the display's pointer", isDroppedFirst: true },
    ])("maps a window over the whole display without the pointer entering it$case", async ({ isDroppedFirst }) => {
        const onEnter = vi.fn();

        if (isDroppedFirst) {
            await render(
                <GtkLabel
                    label="Drop here"
                    controllers={
                        <GtkDropTarget
                            types={[GObject.TYPE_STRING]}
                            actions={Gdk.DragAction.COPY}
                            onDrop={() => true}
                        />
                    }
                />,
            );

            await userEvent.drop(screen.getByText("Drop here"), "payload");
        }

        await withHostWindow(async (host) => {
            const motion = new Gtk.EventControllerMotion();
            motion.connect("enter", onEnter);
            host.addController(motion);
            host.setDefaultSize(1024, 768);
            host.present();
            await waitFor(() => expect(host.getMapped()).toBe(true));
            await new Promise((resolve) => setTimeout(resolve, 300));
        });

        expect(onEnter).not.toHaveBeenCalled();
    });
});
