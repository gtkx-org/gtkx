import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkButton,
    GtkLabel,
    GtkPopover,
    GtkPopoverBin,
    GtkPopoverMenu,
    GtkScrolledWindow,
    GtkSearchEntry,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { future } from "virtual:gtkx-config";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { frames } from "../helpers/frames.js";

const popover = createRef<Gtk.Popover>();
const menu = createRef<Gtk.PopoverMenu>();

const inWindow = (content: ReactNode): ReactNode => (
    <GtkWindow defaultWidth={700} defaultHeight={500}>
        {content}
    </GtkWindow>
);

const open = async (target: Gtk.Popover | null): Promise<void> => {
    await act(() => target?.popup());

    await waitFor(() => {
        expect(target?.getMapped()).toBe(true);
    });

    if (target) {
        await frames(target, 2);
    }
};

const getPosition = (target: Gtk.Popover | null): number[] => {
    const surface = target?.getSurface();

    return surface instanceof Gdk.Popup ? [surface.getPositionX(), surface.getPositionY()] : [];
};

describe.runIf(future.v3UseGlitter)("an open popover", () => {
    it("takes no room in the box that holds it", async () => {
        await render(
            inWindow(
                <GtkBox>
                    <GtkBox name="holder">
                        <GtkButton label="Search" />
                        <GtkPopover ref={popover}>
                            <GtkSearchEntry hexpand />
                        </GtkPopover>
                    </GtkBox>
                    <GtkButton label="Next" />
                </GtkBox>,
            ),
            { container: rootElement },
        );

        const width = screen.getByName("holder").getWidth();
        await open(popover.current);
        expect(screen.getByName("holder").getWidth()).toBe(width);
    });

    it("keeps its place from left to right when its widget is scrolled away", async () => {
        const scrolled = createRef<Gtk.ScrolledWindow>();

        await render(
            inWindow(
                <GtkScrolledWindow ref={scrolled}>
                    <GtkBox orientation={Gtk.Orientation.VERTICAL} heightRequest={3000}>
                        <GtkLabel label="Ada" halign={Gtk.Align.START} marginStart={300}>
                            <GtkPopover ref={popover} autohide={false}>
                                <GtkLabel label="Details" />
                            </GtkPopover>
                        </GtkLabel>
                    </GtkBox>
                </GtkScrolledWindow>,
            ),
            { container: rootElement },
        );

        await open(popover.current);
        const [x] = getPosition(popover.current);
        await act(() => scrolled.current?.getVadjustment().setValue(1000));
        await frames(screen.getByText("Ada"), 5);
        expect(getPosition(popover.current)[0]).toBe(x);
    });

    it("stays on the screen when its widget fills the window", async () => {
        await render(
            <GtkWindow decorated={false} fullscreened>
                <GtkPopoverBin name="bin" menuModel={<GMenu items={[{ label: "Copy" }, { label: "Paste" }]} />}>
                    <GtkLabel label="Content" />
                </GtkPopoverBin>
            </GtkWindow>,
            { container: rootElement },
        );

        const bin = screen.getByName("bin", { as: Gtk.PopoverBin });
        await frames(bin, 3);
        await act(() => bin.popup());

        await waitFor(() => {
            expect(bin.getPopover()?.getMapped()).toBe(true);
        });

        await frames(bin, 5);
        const entry = screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Paste" });
        const shown = bin.getPopover();
        const [, bounds] = entry.computeBounds(shown ?? entry);
        const top = (getPosition(shown)[1] ?? 0) + (shown?.getSurfaceTransform()[1] ?? 0);
        expect(top + bounds.getY() + bounds.getHeight()).toBeLessThanOrEqual(bin.getHeight());
    });
});

describe.runIf(future.v3UseGlitter)("the submenu of a right-to-left menu", () => {
    beforeEach(() => {
        Gtk.Widget.setDefaultDirection(Gtk.TextDirection.RTL);

        onTestFinished(() => {
            Gtk.Widget.setDefaultDirection(Gtk.TextDirection.LTR);
        });
    });

    const openMenu = async (flags: Gtk.PopoverMenuFlags): Promise<Gtk.Widget> => {
        await render(
            inWindow(
                <GtkButton label="File" halign={Gtk.Align.CENTER}>
                    <GtkPopoverMenu
                        ref={menu}
                        flags={flags}
                        menuModel={<GMenu items={[{ label: "Open With", submenu: [{ label: "Text Editor" }] }]} />}
                    />
                </GtkButton>,
            ),
            { container: rootElement },
        );

        await open(menu.current);
        const entry = screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Open With" });
        entry.grabFocus();

        return entry;
    };

    it("opens with the Left key and closes with the Right key", async () => {
        await openMenu(Gtk.PopoverMenuFlags.SLIDING);
        await userEvent.keyboard("{ArrowLeft}");
        expect(menu.current?.visibleSubmenu).toBe("Open With");
        await userEvent.keyboard("{ArrowRight}");
        expect(menu.current?.visibleSubmenu).toBe("main");
    });

    it("opens on the left of its entry", async () => {
        await userEvent.click(await openMenu(Gtk.PopoverMenuFlags.NESTED));
        const entry = screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Text Editor" });
        const submenu = entry.getAncestor(Gtk.PopoverMenu);
        await frames(entry, 2);
        expect(getPosition(submenu instanceof Gtk.PopoverMenu ? submenu : null)[0]).toBeLessThan(0);
    });
});
