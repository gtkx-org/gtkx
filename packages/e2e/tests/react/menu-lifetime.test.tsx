import type { GMenuProps } from "@gtkx/jsx/gio";
import type { ReactNode } from "react";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu, GMenuItem } from "@gtkx/jsx/gio";
import { GtkButton, GtkLabel, GtkMenuButton, GtkPopoverMenu } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { gcUntil } from "../helpers/native-utils.js";

type Items = NonNullable<GMenuProps["items"]>;
type HeldSection = { section: Gtk.Widget; menuBox: WeakRef<Gtk.Widget> };

const ARCHIVE: Items[number] = { label: "Archive", action: "card.archive" };
const RESTORE: Items[number] = { label: "Restore", action: "card.restore" };
const MOVE_TO: Items[number] = { label: "Move To", submenu: [{ label: "Backlog", action: "card.move" }] };
const DUE_DATE: Items[number] = { custom: "due-date" };

const CardMenu = ({ items }: { items: Items }) => (
    <GtkButton label="Card">
        <GtkPopoverMenu
            visible
            menuModel={
                <GMenu>
                    <GMenuItem section={<GMenu items={items} />} />
                </GMenu>
            }
            customChildren={{ "due-date": <GtkLabel label="Due Date" /> }}
        />
    </GtkButton>
);

const entryText = (entry: Gtk.Widget): string | null => {
    const text = new GObject.Value();
    text.init(GObject.TYPE_STRING);
    entry.getProperty("text", text);

    return text.getString();
};

const shownEntries = async (): Promise<(string | null)[]> => {
    const entries = await screen.findAllByRole(Gtk.AccessibleRole.MENU_ITEM);

    return entries.map(entryText);
};

const requireParent = (widget: Gtk.Widget): Gtk.Widget => {
    const parent = widget.getParent();

    if (parent === null) {
        throw new Error("Expected the widget to have a parent");
    }

    return parent;
};

const holdSection = async (label: string): Promise<HeldSection> => {
    const entry = await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: label });
    const section = requireParent(requireParent(entry));

    return { section, menuBox: new WeakRef(requireParent(requireParent(section))) };
};

const collectMenuBox = async ({ menuBox }: HeldSection): Promise<void> => {
    await gcUntil(() => menuBox.deref() === undefined);
    expect(menuBox.deref()).toBeUndefined();
};

describe("a menu with custom children whose entries change after a query", () => {
    it("shows a submenu added after a custom child", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<CardMenu items={[ARCHIVE]} />);
            expect(await shownEntries()).toEqual(["Archive"]);

            await rerender(<CardMenu items={[DUE_DATE, MOVE_TO, ARCHIVE]} />);
            expect(await shownEntries()).toEqual(["Move To", "Archive"]);
            expect(screen.getByText("Due Date")).toBeVisible();
        });

        expect(criticals).toEqual([]);
    });

    it("shows a custom child whose entry is removed and added again", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<CardMenu items={[DUE_DATE, ARCHIVE]} />);
            expect(await shownEntries()).toEqual(["Archive"]);

            await rerender(<CardMenu items={[ARCHIVE]} />);
            expect(screen.queryByText("Due Date")).toBeNull();

            await rerender(<CardMenu items={[DUE_DATE, ARCHIVE]} />);
            expect(await shownEntries()).toEqual(["Archive"]);
            expect(screen.getByText("Due Date")).toBeVisible();
        });

        expect(criticals).toEqual([]);
    });

    it.each([
        { kind: "an entry", added: RESTORE },
        { kind: "a submenu", added: MOVE_TO },
    ])("adds $kind only to the section it shows", async ({ added }) => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<CardMenu items={[ARCHIVE]} />);
            const held = await holdSection("Archive");
            await rerender(<CardMenu items={[DUE_DATE, ARCHIVE]} />);
            await collectMenuBox(held);

            await rerender(<CardMenu items={[DUE_DATE, ARCHIVE, added]} />);
            expect(await shownEntries()).toEqual(["Archive", added.label]);
            expect(held.section.getFirstChild()).toBeNull();
        });

        expect(criticals).toEqual([]);
    });
});

const hosts: { host: string; Host: (props: { menu: Gio.MenuModel | null }) => ReactNode }[] = [
    {
        host: "a popover menu that is mounted again",
        Host: ({ menu }) => (
            <GtkButton label="Card">{menu !== null && <GtkPopoverMenu visible menuModel={menu} />}</GtkButton>
        ),
    },
    {
        host: "a popover menu that shows it again",
        Host: ({ menu }) => (
            <GtkButton label="Card">
                <GtkPopoverMenu visible menuModel={menu} />
            </GtkButton>
        ),
    },
];

const cardMenu = (): { menu: Gio.Menu; section: Gio.Menu } => {
    const menu = new Gio.Menu();
    const section = new Gio.Menu();
    section.append("Archive", "card.archive");
    menu.appendSection(null, section);

    return { menu, section };
};

const columnMenu = (): Gio.Menu => {
    const menu = new Gio.Menu();
    menu.append("Backlog", "card.move");

    return menu;
};

describe("an application's menu that changes while it is not shown", () => {
    it.each(hosts)("shows the added submenu in $host", async ({ Host }) => {
        const { menu, section } = cardMenu();
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<Host menu={menu} />);
            const held = await holdSection("Archive");
            await rerender(<Host menu={null} />);
            await collectMenuBox(held);

            section.appendSubmenu("Move To", columnMenu());
            await rerender(<Host menu={menu} />);
            expect(await shownEntries()).toEqual(["Archive", "Move To"]);
        });

        expect(criticals).toEqual([]);
    });

    it("shows the added submenu in the popover a menu button builds for it", async () => {
        const { menu, section } = cardMenu();
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<GtkMenuButton label="Card" menuModel={menu} />);
            await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Card" }));
            const held = await holdSection("Archive");
            await userEvent.keyboard("{Escape}");
            await rerender(<GtkMenuButton label="Card" menuModel={null} />);
            await collectMenuBox(held);

            section.appendSubmenu("Move To", columnMenu());
            await rerender(<GtkMenuButton label="Card" menuModel={menu} />);
            await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Card" }));
            expect(await shownEntries()).toEqual(["Archive", "Move To"]);
        });

        expect(criticals).toEqual([]);
    });
});
