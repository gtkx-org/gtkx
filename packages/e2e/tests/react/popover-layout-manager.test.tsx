import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkBoxLayout, GtkButton, GtkMenuButton, GtkPopover, type GtkPopoverProps } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const LAYOUT_MANAGERS: [string, () => GtkPopoverProps["layoutManager"]][] = [
    ["a layout manager element", () => <GtkBoxLayout />],
    ["a layout manager", () => new Gtk.BoxLayout()],
];

const ui = (layoutManager?: GtkPopoverProps["layoutManager"]) => (
    <GtkMenuButton
        label="Open"
        popover={
            <GtkPopover layoutManager={layoutManager}>
                <GtkButton label="Content" widthRequest={300} heightRequest={200} />
            </GtkPopover>
        }
    />
);

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

describe.skipIf(future.v3ExactPropTypes)("a popover given a layout manager", () => {
    it.each(LAYOUT_MANAGERS)("opens with a warning for %s", async (_name, createLayoutManager) => {
        const stderr = observeStderr();
        await render(ui(createLayoutManager()));
        expect(stderr).toHaveBeenCalledTimes(1);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open" }));

        await waitFor(() => {
            expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Content" })).toBeVisible();
        });
    });
});

describe.runIf(future.v3ExactPropTypes)("a popover given a layout manager (future.v3ExactPropTypes)", () => {
    it.each(LAYOUT_MANAGERS)("throws for %s", async (_name, createLayoutManager) => {
        await expect(render(ui(createLayoutManager()))).rejects.toThrow();
    });

    it("throws when a layout manager is added to it", async () => {
        const { rerender } = await render(ui());
        await expect(rerender(ui(<GtkBoxLayout />))).rejects.toThrow();
    });
});

describe("a popover given no layout manager", () => {
    it("shows a box with a layout manager of its own, without a warning", async () => {
        const stderr = observeStderr();

        await render(
            <GtkMenuButton
                label="Open"
                popover={
                    <GtkPopover layoutManager={null}>
                        <GtkBox layoutManager={<GtkBoxLayout spacing={6} />}>
                            <GtkButton label="Content" />
                        </GtkBox>
                    </GtkPopover>
                }
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open" }));

        await waitFor(() => {
            expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Content" })).toBeVisible();
        });

        expect(stderr).not.toHaveBeenCalled();
    });
});
