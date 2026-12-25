import type { GMenuProps } from "@gtkx/jsx/gio";
import type { ReactElement, ReactNode } from "react";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu, GMenuItem } from "@gtkx/jsx/gio";
import { GtkBox, GtkButton, GtkEntry, GtkLabel, GtkMenuButton, GtkPopoverMenu, GtkPopoverMenuBar } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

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

    return entries.filter((entry) => entry.getCssName() === "modelbutton").map(entryText);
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

const PLAN: Items[number] = { label: "Plan" };
const DONE: Items[number] = { label: "Done" };
const COLUMNS: Items[number] = { label: "Columns", submenu: [{ label: "Backlog" }] };
const TODAY: Items[number] = { label: "Today", section: [PLAN, COLUMNS] };
const LATER: Items[number] = { label: "Later", section: [DONE] };
const MORE: Items[number] = { label: "More", submenu: [PLAN, COLUMNS] };

const requireEntry = (name: string): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name });

const openEntries = async (names: string[]): Promise<void> => {
    for (const name of names) {
        await userEvent.click(requireEntry(name));
    }
};

/** Runs `change`, which takes the menu entry or submenu of `find` out of its menu, and waits until it is released. */
const changeMenu = async (find: () => Gtk.Widget, change: () => Promise<void>): Promise<void> => {
    const witness = finalizationWitness(find());
    await change();
    await gcUntil(() => !isNativeHandleAlive(witness));
    expect(isNativeHandleAlive(witness)).toBe(false);
};

const requireColumns = (): Gtk.Widget => requireEntry("Columns");

const requireColumnsMenu = (): Gtk.Widget => {
    const menu = requireEntry("Backlog").getAncestor(Gtk.PopoverMenu);

    if (menu === null) {
        throw new Error("Expected the entry to be in a menu");
    }

    return menu;
};

/** Points at "Plan" and moves on to the entry after it with the keyboard. */
const moveToDone = async (): Promise<void> => {
    await userEvent.hover(requireEntry("Plan"));
    await waitFor(() => {
        expect(requireEntry("Plan")).toHaveFocus();
    });
    await userEvent.keyboard("{ArrowDown}");
    expect(requireEntry("Done")).toHaveFocus();
};

const SlidingMenu = ({ items, isOpen = true }: { items: Items; isOpen?: boolean }) => (
    <GtkButton label="Card">
        <GtkPopoverMenu visible={isOpen} menuModel={<GMenu items={items} />} />
    </GtkButton>
);

const NestedMenu = ({ menuModel }: { menuModel: ReactElement }) => (
    <GtkBox>
        <GtkEntry />
        <GtkButton label="Card">
            <GtkPopoverMenu visible flags={Gtk.PopoverMenuFlags.NESTED} menuModel={menuModel} />
        </GtkButton>
    </GtkBox>
);

const MenuBar = ({ menuModel }: { menuModel: ReactElement }) => (
    <GtkPopoverMenuBar
        menuModel={
            <GMenu>
                <GMenuItem label="File" submenu={menuModel} />
            </GMenu>
        }
    />
);

const nestedHosts = [
    { host: "a nested menu", Host: NestedMenu, open: ["Columns"] },
    { host: "a menu bar", Host: MenuBar, open: ["File", "Columns"] },
];

describe("an open menu whose entries change", () => {
    it.each([
        {
            change: "its section moves",
            open: ["Columns"],
            from: [TODAY, LATER],
            to: [LATER, TODAY],
            outer: ["Done", "Plan", "Columns"],
        },
        {
            change: "the entry around it moves",
            open: ["More", "Columns"],
            from: [MORE, DONE],
            to: [DONE, MORE],
            outer: ["More", "Plan", "Columns"],
        },
    ])("keeps the shown submenu and its back button when $change", async ({ open, from, to, outer }) => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<SlidingMenu items={from} />);
            await openEntries(open);
            await changeMenu(requireColumns, () => rerender(<SlidingMenu items={to} />));
            expect(await shownEntries()).toEqual(["Columns", "Backlog"]);

            await userEvent.click(requireEntry("Columns"));
            expect(await shownEntries()).toEqual(outer);
        });

        expect(criticals).toEqual([]);
    });

    it("shows its first page when the shown submenu leaves with a section of an application's menu", async () => {
        const section = new Gio.Menu();
        section.appendSubmenu("Columns", columnMenu());
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<SlidingMenu items={[{ section }, DONE]} />);
            await openEntries(["Columns"]);
            await changeMenu(requireColumns, () => rerender(<SlidingMenu items={[DONE]} />));
            expect(await shownEntries()).toEqual(["Done"]);
        });

        expect(criticals).toEqual([]);
    });

    it("goes back from a submenu whose section moved before the menu opened", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<SlidingMenu isOpen={false} items={[TODAY, LATER]} />);
            await rerender(<SlidingMenu isOpen={false} items={[LATER, TODAY]} />);
            await gcUntil(() => false, 10);
            await rerender(<SlidingMenu items={[LATER, TODAY]} />);
            await openEntries(["Columns"]);
            expect(await shownEntries()).toEqual(["Columns", "Backlog"]);

            await userEvent.click(requireEntry("Columns"));
            expect(await shownEntries()).toEqual(["Done", "Plan", "Columns"]);
        });

        expect(criticals).toEqual([]);
    });

    describe.each(nestedHosts)("in $host", ({ Host, open }) => {
        it.each([
            {
                change: "gets another label",
                to: [PLAN, DONE, { ...COLUMNS, label: "Lists" }],
                shown: ["Plan", "Done", "Lists"],
            },
            { change: "is removed", to: [PLAN, DONE], shown: ["Plan", "Done"] },
        ])("goes on to the other entries after the entry of the open submenu $change", async ({ to, shown }) => {
            const criticals = await collectCriticals(async () => {
                const { rerender } = await render(<Host menuModel={<GMenu items={[PLAN, DONE, COLUMNS]} />} />);
                await openEntries(open);
                expect(await shownEntries()).toEqual(["Plan", "Done", "Columns", "Backlog"]);

                await changeMenu(requireColumnsMenu, () => rerender(<Host menuModel={<GMenu items={to} />} />));
                await moveToDone();
                expect(await shownEntries()).toEqual(shown);
            });

            expect(criticals).toEqual([]);
        });
    });

    it("goes on to the other entries after the open submenu is removed while the focus is outside the menu", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<NestedMenu menuModel={<GMenu items={[PLAN, DONE, COLUMNS]} />} />);
            await openEntries(["Columns"]);
            await act(() => void screen.getByRole(Gtk.AccessibleRole.TEXT_BOX).grabFocus());
            await changeMenu(requireColumnsMenu, () =>
                rerender(<NestedMenu menuModel={<GMenu items={[PLAN, DONE]} />} />),
            );
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveFocus();

            await moveToDone();
            expect(await shownEntries()).toEqual(["Plan", "Done"]);
        });

        expect(criticals).toEqual([]);
    });

    it("goes on to the entries of the menu that replaces its own while a submenu is open", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(
                <NestedMenu menuModel={<GMenu key="card" items={[PLAN, DONE, COLUMNS]} />} />,
            );
            await openEntries(["Columns"]);
            await changeMenu(requireColumnsMenu, () =>
                rerender(<NestedMenu menuModel={<GMenu key="list" items={[PLAN, DONE, RESTORE]} />} />),
            );
            await moveToDone();
            expect(await shownEntries()).toEqual(["Plan", "Done", "Restore"]);
        });

        expect(criticals).toEqual([]);
    });
});

describe("a menu whose only custom child leaves with its entry", () => {
    const DueDateMenu = ({ hasDueDate }: { hasDueDate: boolean }) => (
        <GtkButton label="Card">
            <GtkPopoverMenu
                visible
                menuModel={<GMenu items={hasDueDate ? [DUE_DATE, PLAN] : [PLAN]} />}
                customChildren={hasDueDate ? { "due-date": <GtkLabel label="Due Date" /> } : {}}
            />
        </GtkButton>
    );

    it("shows the child again when both come back", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<DueDateMenu hasDueDate />);
            await rerender(<DueDateMenu hasDueDate={false} />);
            expect(screen.queryByText("Due Date")).toBeNull();
            await gcUntil(() => false, 10);

            await rerender(<DueDateMenu hasDueDate />);
            expect(screen.getByText("Due Date")).toBeVisible();
        });

        expect(criticals).toEqual([]);
    });
});
