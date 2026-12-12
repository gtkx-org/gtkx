import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton, GtkEventControllerMotion, GtkMenuButton, GtkPopover } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";
import { withHostWindow } from "./widget-fixtures.js";

describe("widgets the pointer never moved onto", () => {
    it("opens a popover without the pointer entering it or its widgets", async () => {
        const onEnter = vi.fn<(name: string) => void>();
        await render(
            <GtkMenuButton
                label="Menu"
                popover={
                    <GtkPopover controllers={<GtkEventControllerMotion onEnter={() => onEnter("popover")} />}>
                        <GtkButton
                            label="Item"
                            controllers={<GtkEventControllerMotion onEnter={() => onEnter("item")} />}
                        />
                    </GtkPopover>
                }
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Item" });

        expect(onEnter).not.toHaveBeenCalled();
    });

    it("maps a window over the whole display without the pointer entering it", async () => {
        const onEnter = vi.fn();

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
