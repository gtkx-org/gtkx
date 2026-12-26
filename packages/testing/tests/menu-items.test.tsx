import { setTimeout as delay } from "node:timers/promises";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction } from "@gtkx/jsx/gio";
import { GtkButton, GtkPopoverMenu } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { rootElement } from "@gtkx/react";
import { createRef } from "react";
import { beforeEach, describe, expect, it } from "vitest";

const { MENU_ITEM } = Gtk.AccessibleRole;
/** How long GTK waits in milliseconds before a pointer that rests on a menu item opens its submenu. */
const SUBMENU_DELAY = 80;

const popup = createRef<Gtk.PopoverMenu>();
const chosen: string[] = [];

const openMenu = async (): Promise<void> => {
    await act(() => popup.current?.popup());
};
const item = (name: string): Gtk.Accessible => screen.getByRole(MENU_ITEM, { name });
const isShown = (name: string): boolean => screen.queryByRole(MENU_ITEM, { name }) !== null;

describe("the items of a menu with nested submenus", () => {
    beforeEach(async () => {
        chosen.length = 0;
        await render(
            <AdwApplication>
                <AdwApplicationWindow
                    actions={["copy", "rename"].map((name) => (
                        <GSimpleAction key={name} name={name} onActivate={() => chosen.push(name)} />
                    ))}
                >
                    <GtkButton label="Anchor">
                        <GtkPopoverMenu
                            ref={popup}
                            flags={Gtk.PopoverMenuFlags.NESTED}
                            menuModel={
                                <GMenu
                                    items={[
                                        { label: "Copy", action: "win.copy" },
                                        { label: "Share", submenu: [{ label: "Mail", action: "win.mail" }] },
                                        { label: "Export", submenu: [{ label: "Print", action: "win.print" }] },
                                        { label: "Rename", action: "win.rename" },
                                    ]}
                                />
                            }
                        />
                    </GtkButton>
                </AdwApplicationWindow>
            </AdwApplication>,
            { container: rootElement },
        );
        await openMenu();
    });

    it("open their submenu as the pointer enters them", async () => {
        await userEvent.hover(item("Share"));

        expect(isShown("Mail")).toBe(true);
    });

    it("take the focus as the pointer enters them", async () => {
        await userEvent.hover(item("Rename"));

        expect(item("Rename")).toHaveFocus();
    });

    it("open their submenu again in a menu opened again", async () => {
        await userEvent.hover(item("Share"));
        await userEvent.keyboard("{Escape}");
        await openMenu();
        await userEvent.hover(item("Share"));

        expect(isShown("Mail")).toBe(true);
    });

    it.each([{ hovered: ["Share"] }, { hovered: ["Share", "Export"] }, { hovered: ["Rename"] }])(
        "leave the focus out of a menu that Escape closes after the pointer moved over $hovered",
        async ({ hovered }) => {
            for (const name of hovered) {
                await userEvent.hover(item(name));
            }

            await userEvent.keyboard("{Escape}");
            await delay(SUBMENU_DELAY * 2);

            expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Anchor" })).toHaveFocus();
        },
    );

    it.each([
        { helper: "keyboard", press: () => userEvent.keyboard("{ArrowDown}") },
        { helper: "tab", press: () => userEvent.tab(screen.getByRole(Gtk.AccessibleRole.MENU)) },
    ])(
        "leave the focus on the item that $helper moves it to after the pointer entered another one",
        async ({ press }) => {
            await userEvent.hover(item("Copy"));
            await press();
            await delay(SUBMENU_DELAY * 2);

            expect(item("Share")).toHaveFocus();
        },
    );

    it("give the keys to the item the pointer moved to while the submenu of another item is open", async () => {
        await userEvent.hover(item("Share"));
        await userEvent.hover(item("Copy"));
        await userEvent.keyboard("{ArrowDown}");

        expect(item("Share")).toHaveFocus();
        expect(isShown("Mail")).toBe(false);
    });

    it("are chosen with one click while the submenu of another item is open", async () => {
        await userEvent.click(item("Share"));
        await userEvent.click(item("Rename"));

        expect(chosen).toEqual(["rename"]);
        expect(isShown("Rename")).toBe(false);
    });

    it("stay highlighted with their submenu open as the pointer enters the menu beside them", async () => {
        const share = screen.getByRole(MENU_ITEM, { name: "Share", as: Gtk.Widget });
        const menu = screen.getByRole(Gtk.AccessibleRole.MENU);
        await userEvent.keyboard(share, "{ArrowRight}");
        await userEvent.hover(menu, { y: 2 });

        expect(isShown("Mail")).toBe(true);
        expect(share.getStateFlags() & Gtk.StateFlags.SELECTED).not.toBe(0);
    });

    it("keep their open submenu open when they are clicked", async () => {
        await userEvent.click(item("Share"));
        await userEvent.click(item("Share"));

        expect(isShown("Mail")).toBe(true);
    });

    it("move the focus into their submenu without enabled items when they are clicked", async () => {
        await userEvent.hover(item("Share"));
        await userEvent.click(item("Share"));
        const submenu = screen.getByRole(MENU_ITEM, { name: "Mail", as: Gtk.Widget }).getAncestor(Gtk.PopoverMenu);

        expect(submenu?.getRoot()?.getFocus()?.getAncestor(Gtk.PopoverMenu)).toBe(submenu);
    });
});
